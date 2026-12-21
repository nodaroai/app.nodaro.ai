/**
 * A content-check blocked result's files (lib/content-check-hold.ts, decided
 * 2026-12-09 and 2026-12-10): the record before anything slow, every file
 * deleted from its public key and purged at the edge whatever its copy did,
 * a hold never marked finished on an unread store record, the copy deadline,
 * the claims, and the sweep that finishes, expires and cleans up after it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const JOB = "11111111-2222-4333-8444-555555555555"
const OTHER_JOB = "22222222-3333-4444-8555-666666666666"

interface Call { table: string; op: "select" | "update"; values?: Record<string, unknown>; columns?: string; filters: Array<[string, string, unknown]> }

const db = vi.hoisted(() => {
  const calls: Call[] = []
  const state = { handler: (_call: Call): { data: unknown; error: unknown } => ({ data: [], error: null }) }
  function chain(call: Call): Record<string, unknown> {
    const q: Record<string, unknown> = {}
    for (const op of ["eq", "in", "lt", "gt", "is"]) q[op] = (c: string, v: unknown) => (call.filters.push([op, c, v]), q)
    q.or = (f: string) => (call.filters.push(["or", f, null]), q)
    q.order = () => q
    q.limit = () => q
    q.select = (cols: string) => ((call.columns = cols), q)
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve().then(() => state.handler(call)).then(resolve, reject)
    return q
  }
  const from = (table: string) => ({
    select: (columns: string) => {
      const call: Call = { table, op: "select", columns, filters: [] }
      calls.push(call)
      return chain(call)
    },
    update: (values: Record<string, unknown>) => {
      const call: Call = { table, op: "update", values, filters: [] }
      calls.push(call)
      return chain(call)
    },
  })
  return { calls, state, from }
})
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: db.from } }))
vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => "env-a" }))

const h = vi.hoisted(() => ({
  config: { R2_PUBLIC_URL: "https://cdn.test", STORAGE_DELETES: "on", CONTENT_CHECK_HOLD_FILES: "on" } as Record<string, unknown>,
  bucket: new Set<string>(),
  listed: [] as Array<{ key: string; lastModified?: Date }>,
  serverOutput: { ok: true, value: {} as Record<string, unknown> },
}))
vi.mock("@/lib/config.js", () => ({ config: h.config, hasCredits: () => true }))

const storage = vi.hoisted(() => ({
  r2KeyFromOurUrl: (url: string) => (url.startsWith("https://cdn.test/") ? url.slice("https://cdn.test/".length) : null),
  headR2Object: vi.fn(async (key: string, _opts?: unknown) => (h.bucket.has(key) ? { exists: true, sizeBytes: 5, contentType: "video/mp4" } : { exists: false })),
  listObjectsByPrefixWithMeta: vi.fn(async (_prefix: string) => h.listed),
}))
vi.mock("@/lib/storage.js", () => storage)

const held = vi.hoisted(() => ({
  copyObjectToHeldKey: vi.fn(async (source: string, key: string, _opts?: { signal?: AbortSignal }) => {
    if (!h.bucket.has(source)) return { status: "missing" as const }
    h.bucket.add(key)
    return { status: "copied" as const, bytes: 5, contentType: "video/mp4" }
  }),
  deleteHeldObjects: vi.fn(async (keys: readonly string[]) => ({ deleted: [...keys], notDeleted: [] as string[], skipped: false })),
}))
vi.mock("@/lib/held-objects.js", () => held)

const stores = vi.hoisted(() => ({
  readServerOutputChecked: vi.fn(async (_jobId: string) => (h.serverOutput.ok ? { ok: true as const, serverOutput: h.serverOutput.value } : { ok: false as const })),
  discardStoredObjectsOfFailedJob: vi.fn(async (_jobId: string, _row: unknown) => true),
}))
vi.mock("@/lib/job-server-output.js", () => stores)
const sets = vi.hoisted(() => ({ discardEndedSetImages: vi.fn(async (_jobId: string) => {}) }))
vi.mock("@/lib/image-set-storage.js", () => sets)

const outputs = vi.hoisted(() => ({ deleteOwnedObjects: vi.fn(async (..._args: unknown[]) => 0) }))
vi.mock("@/lib/job-policy-outputs.js", async (orig) => ({ ...(await orig<typeof import("@/lib/job-policy-outputs.js")>()), deleteOwnedObjects: outputs.deleteOwnedObjects }))

const edge = vi.hoisted(() => ({ purgeEdgeUrls: vi.fn(async (_urls: readonly string[]) => ({ status: "done" }) as { status: string; error?: string }) }))
vi.mock("@/lib/edge-purge.js", () => edge)
vi.mock("@/lib/public-addresses.js", () => ({ publicAddressesOf: (key: string) => [`https://cdn.test/${key}`] }))
const reports = vi.hoisted(() => ({ insertAppReport: vi.fn(async (_r: Record<string, unknown>) => true) }))
vi.mock("@/lib/app-reports.js", () => reports)

import {
  _resetHeldOrphanPassForTests,
  beginBlockedResultFiles,
  finishBlockedResultFiles,
  EDGE_PURGE_BOUND_MS,
  HELD_COPY_DEADLINE_MS,
  HELD_ORPHAN_AGE_MS,
  HELD_PENDING_GRACE_MS,
  purgeBlockedResultAddresses,
  readHold,
  readHoldStates,
  sweepHeldContentCheckFiles,
  type BlockedResultFiles,
  type BlockedResultFilesInput,
} from "@/lib/content-check-hold.js"

const OUT = { videoUrl: `https://cdn.test/videos/${JOB}.mp4`, thumbnailUrl: `https://cdn.test/thumbnails/${JOB}.png`, inputUrl: "https://cdn.test/videos/someone-else.mp4" }
const MASTER = `videos/${JOB}-master.mov`
const KEY_RE = new RegExp(`^held/content-check/${JOB}/[0-9a-f]{32}/`)
const updates = () => db.calls.filter((c) => c.op === "update")
const selects = () => db.calls.filter((c) => c.op === "select")
const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0]!
/** The sweep's two reads: the pending holds not yet expired, and every expired hold. */
const isPendingRead = (c: Call) => c.op === "select" && c.filters.some(([op, col]) => op === "gt" && col === "held_until")
const isExpiredRead = (c: Call) => c.op === "select" && c.filters.some(([op, col]) => op === "lt" && col === "held_until")
const claimWrites = () => updates().filter((u) => Object.keys(u.values ?? {}).join() === "held_attempt_at")
const HOLDING: BlockedResultFilesInput = { jobId: JOB, checkId: "check-1", keptStoredObjects: true, failedRow: { server_output: { stored: { [MASTER]: 9 } } }, outputDatas: [OUT, null], set: null }

/** Every read answers no record yet; every update lands. */
function freshRecord(): void {
  db.state.handler = (call) => (call.op === "update" ? { data: [{ id: "check-1" }], error: null } : { data: [], error: null })
}

beforeEach(() => {
  vi.clearAllMocks()
  db.calls.length = 0
  h.bucket.clear()
  h.bucket.add(`videos/${JOB}.mp4`).add(`thumbnails/${JOB}.png`).add(MASTER)
  h.config.STORAGE_DELETES = "on"
  h.config.CONTENT_CHECK_HOLD_FILES = "on"
  h.listed = []
  h.serverOutput = { ok: true, value: { stored: { [MASTER]: 9 } } }
  freshRecord()
  edge.purgeEdgeUrls.mockResolvedValue({ status: "done" })
  stores.discardStoredObjectsOfFailedJob.mockResolvedValue(true)
  _resetHeldOrphanPassForTests()
})
afterEach(() => vi.restoreAllMocks())

describe("beginBlockedResultFiles: the record, right after the failure", () => {
  it("a block that does not hold reads and writes nothing", async () => {
    const files = await beginBlockedResultFiles({ ...HOLDING, keptStoredObjects: false, checkId: null, failedRow: null })
    expect(files).toMatchObject({ kind: "plain", reason: "not_holding", outputs: [`videos/${JOB}.mp4`, `thumbnails/${JOB}.png`] })
    expect(db.calls).toEqual([])
  })

  it("writes the pending record and its claim (planned keys, the outputs and the stored keys the failure handed back, the expiry), and copies or deletes nothing yet", async () => {
    const before = Date.now()
    const files = await beginBlockedResultFiles(HOLDING)
    expect(files.kind).toBe("hold")
    const [pending] = updates()
    expect(pending!.values).toMatchObject({ held_state: "pending", held_attempt_at: expect.any(String) })
    expect(pending!.filters).toEqual(expect.arrayContaining([["eq", "id", "check-1"], ["eq", "job_id", JOB], ["eq", "held_state", "none"]]))
    const keys = pending!.values!.held_keys as string[]
    expect(keys).toHaveLength(3)
    for (const k of keys) expect(k).toMatch(KEY_RE)
    expect(pending!.values!.held_sources).toEqual([
      { source: `videos/${JOB}.mp4`, from: "output", held: null },
      { source: `thumbnails/${JOB}.png`, from: "output", held: null },
      { source: MASTER, from: "stored", held: null },
    ])
    const until = Date.parse(pending!.values!.held_until as string) - before
    expect(until).toBeGreaterThanOrEqual(7 * 24 * 3_600_000 - 1_000)
    expect(until).toBeLessThanOrEqual(7 * 24 * 3_600_000 + 60_000)
    // The failure's own row: the store record is not read again.
    expect(stores.readServerOutputChecked).not.toHaveBeenCalled()
    expect(held.copyObjectToHeldKey).not.toHaveBeenCalled()
    expect(outputs.deleteOwnedObjects).not.toHaveBeenCalled()
    // Another job's file the output echoes is never planned.
    expect(JSON.stringify(db.calls)).not.toContain("someone-else")
  })

  it("no row handed back (a write whose answer was lost): the store record is read; unread, the plan has the outputs alone", async () => {
    await beginBlockedResultFiles({ ...HOLDING, failedRow: null })
    expect(stores.readServerOutputChecked).toHaveBeenCalledWith(JOB)
    expect((updates()[0]!.values!.held_sources as unknown[]).length).toBe(3)
    db.calls.length = 0
    h.serverOutput = { ok: false, value: {} }
    await beginBlockedResultFiles({ ...HOLDING, failedRow: null })
    expect((updates()[0]!.values!.held_sources as unknown[]).length).toBe(2)
  })

  it("a record that cannot take the hold (a database without its columns), or no file at all: the plain deletes", async () => {
    db.state.handler = (call) => (call.op === "update" ? { data: null, error: { code: "42703", message: "column held_state does not exist" } } : { data: [], error: null })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await beginBlockedResultFiles(HOLDING)).toMatchObject({ kind: "plain", reason: "record_failed" })
    expect(warn.mock.calls.flat().join(" ")).toMatch(/migration 945/)
    freshRecord()
    expect(await beginBlockedResultFiles({ ...HOLDING, failedRow: { server_output: {} }, outputDatas: [{ videoUrl: "https://elsewhere.test/x.mp4" }] })).toMatchObject({ kind: "plain", reason: "no_files" })
    expect(held.copyObjectToHeldKey).not.toHaveBeenCalled()
  })

  it("a pending record a live runner holds (a fresh claim): this call claims nothing, deletes and gives back nothing", async () => {
    const live = { id: "check-1", job_id: JOB, severe: false, held_state: "pending", held_keys: [`held/content-check/${JOB}/${"a".repeat(32)}/old.png`], held_sources: [{ source: `images/${JOB}-old.png`, from: "output", held: null }], held_until: new Date(Date.now() + 86_400_000).toISOString(), held_attempt_at: new Date(Date.now() - 60_000).toISOString() }
    db.state.handler = (call) => (call.op === "select" ? { data: [live], error: null } : { data: [{ id: "check-1" }], error: null })
    const files = await beginBlockedResultFiles(HOLDING)
    expect(files).toMatchObject({ kind: "plain", reason: "claimed_elsewhere" })
    expect(updates()).toEqual([])
    expect(await finishBlockedResultFiles(files)).toEqual({ outcome: { status: "not_held", reason: "claimed_elsewhere" }, purgeKeys: [] })
    expect(outputs.deleteOwnedObjects).not.toHaveBeenCalled()
    expect(stores.discardStoredObjectsOfFailedJob).not.toHaveBeenCalled()
  })

  it("a pending record already there: claimed and finished over the union of its files and this call's; another finisher's: the union deleted, never copied", async () => {
    const existing = { id: "check-1", job_id: JOB, severe: false, held_state: "pending", held_keys: [`held/content-check/${JOB}/${"a".repeat(32)}/old.png`], held_sources: [{ source: `images/${JOB}-old.png`, from: "output", held: null }], held_until: new Date(Date.now() + 86_400_000).toISOString(), held_attempt_at: "2026-12-10T00:00:00.000Z" }
    db.state.handler = (call) => (call.op === "select" ? { data: [existing], error: null } : { data: [{ id: "check-1" }], error: null })
    const files = await beginBlockedResultFiles(HOLDING)
    expect(files).toMatchObject({ kind: "hold", extraOutputs: [`videos/${JOB}.mp4`, `thumbnails/${JOB}.png`] })
    expect(updates()[0]!.filters).toEqual(expect.arrayContaining([["eq", "held_attempt_at", "2026-12-10T00:00:00.000Z"], ["eq", "held_state", "pending"]]))
    db.state.handler = (call) => (call.op === "select" ? { data: [existing], error: null } : { data: [], error: null })
    const elsewhere = await beginBlockedResultFiles(HOLDING)
    expect(elsewhere).toMatchObject({ kind: "plain", reason: "claimed_elsewhere", outputs: [`images/${JOB}-old.png`, `videos/${JOB}.mp4`, `thumbnails/${JOB}.png`] })
    // The runner holding the claim (or the sweep after it) handles them: this call deletes and gives back nothing.
    expect(await finishBlockedResultFiles(elsewhere)).toEqual({ outcome: { status: "not_held", reason: "claimed_elsewhere" }, purgeKeys: [] })
    expect(outputs.deleteOwnedObjects).not.toHaveBeenCalled()
    expect(stores.discardStoredObjectsOfFailedJob).not.toHaveBeenCalled()
    expect(edge.purgeEdgeUrls).not.toHaveBeenCalled()
  })
})

describe("finishBlockedResultFiles", () => {
  it("a hold: copies before deletes, the mark after them; every file deleted, the stored one through its claim; the purge left to the caller", async () => {
    const files = await beginBlockedResultFiles(HOLDING)
    db.calls.length = 0
    const finished = await finishBlockedResultFiles(files)
    expect(finished.outcome).toEqual({ status: "held", planned: 3, held: 3 })
    expect(finished.purgeKeys).toEqual([`videos/${JOB}.mp4`, `thumbnails/${JOB}.png`, MASTER])
    // The edge purge is the caller's, last (after the money): never inside the finish.
    expect(edge.purgeEdgeUrls).not.toHaveBeenCalled()
    expect(held.copyObjectToHeldKey.mock.calls.map((c) => c[0])).toEqual([`videos/${JOB}.mp4`, `thumbnails/${JOB}.png`, MASTER])
    expect(order(held.copyObjectToHeldKey)).toBeLessThan(order(stores.discardStoredObjectsOfFailedJob))
    expect(order(held.copyObjectToHeldKey)).toBeLessThan(order(outputs.deleteOwnedObjects))
    expect(stores.discardStoredObjectsOfFailedJob).toHaveBeenCalledWith(JOB, { server_output: { stored: { [MASTER]: 9 } } })
    // The output files, their storage given back; never the stored one (given back once, through its claim).
    expect(outputs.deleteOwnedObjects).toHaveBeenCalledWith(JOB, [expect.objectContaining({ key: `videos/${JOB}.mp4` }), expect.objectContaining({ key: `thumbnails/${JOB}.png` })], { refundOwner: true, set: null })
    expect(sets.discardEndedSetImages).toHaveBeenCalledWith(JOB)
    const done = updates().at(-1)!
    expect(done.values).toMatchObject({ held_state: "held" })
    expect(done.filters).toEqual(expect.arrayContaining([["eq", "id", "check-1"], ["eq", "held_state", "pending"]]))
  })

  it("a copy that fails, a source already gone, or one too large for one copy: recorded as not held, and deleted all the same", async () => {
    h.bucket.delete(`thumbnails/${JOB}.png`)
    held.copyObjectToHeldKey.mockRejectedValueOnce(new Error("storage down"))
    held.copyObjectToHeldKey.mockImplementationOnce(async () => ({ status: "missing" }))
    held.copyObjectToHeldKey.mockImplementationOnce(async () => ({ status: "too_large" }) as never)
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const files = await beginBlockedResultFiles(HOLDING)
    expect((await finishBlockedResultFiles(files)).outcome).toEqual({ status: "held", planned: 3, held: 0 })
    expect((updates().at(-1)!.values!.held_sources as Array<{ held: unknown }>).map((s) => s.held)).toEqual([false, false, false])
    expect((outputs.deleteOwnedObjects.mock.calls[0]![1] as Array<{ key: string }>).map((o) => o.key)).toEqual([`videos/${JOB}.mp4`, `thumbnails/${JOB}.png`])
    expect(stores.discardStoredObjectsOfFailedJob).toHaveBeenCalled()
  })

  it("past the copy deadline: what is not copied is not held, and is deleted all the same", async () => {
    let clock = Date.now()
    vi.spyOn(Date, "now").mockImplementation(() => clock)
    held.copyObjectToHeldKey.mockImplementationOnce(async (source: string, key: string) => {
      clock += HELD_COPY_DEADLINE_MS + 1
      h.bucket.add(key)
      return { status: "copied", bytes: 5, contentType: "video/mp4" }
    })
    const files = await beginBlockedResultFiles(HOLDING)
    expect((await finishBlockedResultFiles(files)).outcome).toEqual({ status: "held", planned: 3, held: 1 })
    expect(held.copyObjectToHeldKey).toHaveBeenCalledTimes(1)
    expect(held.copyObjectToHeldKey.mock.calls[0]![2]).toEqual({ signal: expect.any(AbortSignal) })
    expect(outputs.deleteOwnedObjects).toHaveBeenCalled()
  })

  it("a store record that cannot be read is never taken as 'nothing stored': the public files go, the record stays pending, and the next sweep deletes the kept original", async () => {
    // The failure's answer was lost and the store record cannot be read: planned without the stored key.
    h.serverOutput = { ok: false, value: {} }
    const files = await beginBlockedResultFiles({ ...HOLDING, failedRow: null })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect((await finishBlockedResultFiles(files)).outcome).toMatchObject({ status: "pending" })
    expect(outputs.deleteOwnedObjects).toHaveBeenCalled()
    expect(stores.discardStoredObjectsOfFailedJob).not.toHaveBeenCalled()
    const stayed = updates().at(-1)!
    expect(stayed.values).not.toHaveProperty("held_state")
    // The next sweep, with the read back: the plan takes the stored key before any copy, then it is held and deleted.
    h.serverOutput = { ok: true, value: { stored: { [MASTER]: 9 } } }
    const planned = updates()[0]!.values!
    const now = Date.now()
    db.calls.length = 0
    db.state.handler = (call) => {
      if (call.op === "update") return { data: [{ id: "check-1" }], error: null }
      if (isPendingRead(call)) {
        return { data: [{ id: "check-1", job_id: JOB, severe: false, held_state: "pending", held_keys: planned.held_keys, held_sources: stayed.values!.held_sources, held_until: planned.held_until, held_attempt_at: new Date(now - HELD_PENDING_GRACE_MS - 1).toISOString() }], error: null }
      }
      return { data: [], error: null }
    }
    expect(await sweepHeldContentCheckFiles(now)).toMatchObject({ finished: 1, errors: 0 })
    const extended = updates().find((u) => Array.isArray(u.values?.held_keys))!
    expect(extended.values!.held_sources).toContainEqual({ source: MASTER, from: "stored", held: null })
    expect(held.copyObjectToHeldKey).toHaveBeenCalledWith(MASTER, expect.stringMatching(KEY_RE), expect.anything())
    expect(stores.discardStoredObjectsOfFailedJob).toHaveBeenCalledWith(JOB, { server_output: { stored: { [MASTER]: 9 } } })
    expect(updates().at(-1)!.values).toMatchObject({ held_state: "held" })
  })

  it("a stored key the plan cannot take (its write failed): never copied, deleted all the same, and recorded as not held", async () => {
    const files = await beginBlockedResultFiles({ ...HOLDING, failedRow: { server_output: {} } })
    expect(files.kind === "hold" ? files.record.sources : []).toHaveLength(2)
    // The plan's extension (its new sources not copied yet: every `held` still null) fails; every other update lands.
    const isExtension = (call: Call) => call.op === "update" && Array.isArray(call.values?.held_sources) && (call.values!.held_sources as Array<{ held: unknown }>).every((x) => x.held === null)
    db.state.handler = (call) => (isExtension(call) ? { data: null, error: { message: "down" } } : call.op === "update" ? { data: [{ id: "check-1" }], error: null } : { data: [], error: null })
    db.calls.length = 0
    const finished = await finishBlockedResultFiles(files)
    expect(held.copyObjectToHeldKey.mock.calls.map((c) => c[0])).toEqual([`videos/${JOB}.mp4`, `thumbnails/${JOB}.png`])
    expect(stores.discardStoredObjectsOfFailedJob).toHaveBeenCalledWith(JOB, { server_output: { stored: { [MASTER]: 9 } } })
    const mark = updates().at(-1)!.values!
    expect(mark.held_state).toBe("held")
    expect((mark.held_keys as string[])).toHaveLength(3)
    expect(mark.held_sources).toContainEqual({ source: MASTER, from: "stored", held: false })
    expect(finished.outcome).toEqual({ status: "held", planned: 3, held: 2 })
  })

  it("a store claim that did not run leaves the record pending for the sweep", async () => {
    stores.discardStoredObjectsOfFailedJob.mockResolvedValueOnce(false)
    vi.spyOn(console, "warn").mockImplementation(() => {})
    expect((await finishBlockedResultFiles(await beginBlockedResultFiles(HOLDING))).outcome).toMatchObject({ status: "pending" })
    expect(updates().at(-1)!.values).not.toHaveProperty("held_state")
  })

  it("a pending record finished again deletes the union of its outputs and this call's", async () => {
    const existing = { id: "check-1", job_id: JOB, severe: false, held_state: "pending", held_keys: [`held/content-check/${JOB}/${"a".repeat(32)}/old.png`], held_sources: [{ source: `images/${JOB}-old.png`, from: "output", held: null }], held_until: new Date(Date.now() + 86_400_000).toISOString(), held_attempt_at: null }
    db.state.handler = (call) => (call.op === "select" ? { data: [existing], error: null } : { data: [{ id: "check-1" }], error: null })
    await finishBlockedResultFiles(await beginBlockedResultFiles(HOLDING))
    expect((outputs.deleteOwnedObjects.mock.calls[0]![1] as Array<{ key: string }>).map((o) => o.key)).toEqual([`images/${JOB}-old.png`, `videos/${JOB}.mp4`, `thumbnails/${JOB}.png`])
  })

  it("the plain deletes after a hold that fell back: the deleters the failure skipped, with the stored keys the failure handed back (no read)", async () => {
    const files: BlockedResultFiles = { kind: "plain", input: HOLDING, reason: "record_failed", outputs: [`videos/${JOB}.mp4`] }
    expect(await finishBlockedResultFiles(files)).toEqual({ outcome: { status: "not_held", reason: "record_failed" }, purgeKeys: [`videos/${JOB}.mp4`, MASTER] })
    expect(stores.readServerOutputChecked).not.toHaveBeenCalled()
    expect(stores.discardStoredObjectsOfFailedJob).toHaveBeenCalledWith(JOB, { server_output: { stored: { [MASTER]: 9 } } })
    expect(sets.discardEndedSetImages).toHaveBeenCalledWith(JOB)
    expect(outputs.deleteOwnedObjects).toHaveBeenCalled()
    expect(held.copyObjectToHeldKey).not.toHaveBeenCalled()
    // No row handed back (a write whose answer was lost): read instead.
    vi.clearAllMocks()
    await finishBlockedResultFiles({ ...files, input: { ...HOLDING, failedRow: null } })
    expect(stores.readServerOutputChecked).toHaveBeenCalledWith(JOB)
  })

  it("the plain deletes of a block that never held (the failure ran its own deleters): the outputs, then the purge", async () => {
    const files = await beginBlockedResultFiles({ ...HOLDING, keptStoredObjects: false, checkId: null, failedRow: null })
    expect(await finishBlockedResultFiles(files)).toEqual({ outcome: { status: "not_held", reason: "not_holding" }, purgeKeys: [`videos/${JOB}.mp4`, `thumbnails/${JOB}.png`] })
    expect(stores.discardStoredObjectsOfFailedJob).not.toHaveBeenCalled()
    expect(sets.discardEndedSetImages).not.toHaveBeenCalled()
    expect(outputs.deleteOwnedObjects).toHaveBeenCalled()
    expect(db.calls).toEqual([])
  })
})

describe("purgeBlockedResultAddresses", () => {
  it("switched off: not configured is silent, and a failure is one warning, no alert and no report", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    h.config.CONTENT_CHECK_HOLD_FILES = "off"
    edge.purgeEdgeUrls.mockResolvedValue({ status: "not_configured" })
    await purgeBlockedResultAddresses(JOB, ["videos/a.mp4"])
    expect(warn).not.toHaveBeenCalled()
    edge.purgeEdgeUrls.mockResolvedValue({ status: "failed", error: "500" })
    await purgeBlockedResultAddresses(JOB, ["videos/a.mp4"])
    expect(warn).toHaveBeenCalledTimes(1)
    edge.purgeEdgeUrls.mockRejectedValue(new Error("boom"))
    await purgeBlockedResultAddresses(JOB, ["videos/a.mp4"])
    expect(warn).toHaveBeenCalledTimes(2)
    expect(error).not.toHaveBeenCalled()
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("switched on: not configured or failed is an alert and a report", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    edge.purgeEdgeUrls.mockResolvedValue({ status: "not_configured" })
    await purgeBlockedResultAddresses(JOB, ["videos/a.mp4"])
    expect(reports.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "content-check-held-not-purged", payload: { status: "not_configured" } }))
    edge.purgeEdgeUrls.mockResolvedValue({ status: "failed", error: "500" })
    await purgeBlockedResultAddresses(JOB, ["videos/a.mp4"])
    expect(reports.insertAppReport).toHaveBeenLastCalledWith(expect.objectContaining({ payload: { status: "failed" } }))
    expect(error.mock.calls.flat().join(" ")).toMatch(/\[ALERT\] \[content-check\]/)
  })

  it("bounds the whole purge (every call of it together) and never throws", async () => {
    await purgeBlockedResultAddresses(JOB, ["videos/a.mp4", "videos/b.mp4"])
    const [urls, opts] = edge.purgeEdgeUrls.mock.calls[0] as unknown as [string[], { signal: AbortSignal }]
    expect(urls).toEqual(["https://cdn.test/videos/a.mp4", "https://cdn.test/videos/b.mp4"])
    expect(opts.signal).toBeInstanceOf(AbortSignal)
    expect(EDGE_PURGE_BOUND_MS).toBe(15_000)
    edge.purgeEdgeUrls.mockRejectedValue(new Error("boom"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    await expect(purgeBlockedResultAddresses(JOB, ["videos/a.mp4"])).resolves.toBeUndefined()
  })
})

describe("reads", () => {
  it("readHold: this install's record only; a database without the hold's columns reads as no hold", async () => {
    db.state.handler = () => ({ data: [{ id: "check-1", job_id: JOB, severe: true, held_state: "held", held_keys: ["k"], held_sources: [{ source: "s", from: "output", held: true, bytes: 3 }], held_until: "2026-12-17T00:00:00Z" }], error: null })
    expect(await readHold("check-1")).toMatchObject({ checkId: "check-1", state: "held", severe: true, keys: ["k"], heldUntil: "2026-12-17T00:00:00Z" })
    expect(db.calls[0]!.filters).toEqual(expect.arrayContaining([["eq", "id", "check-1"], ["eq", "runtime_env", "env-a"]]))
    db.state.handler = () => ({ data: null, error: { code: "PGRST204", message: "no column" } })
    expect(await readHold("check-1")).toBeNull()
    db.state.handler = () => ({ data: null, error: { code: "500", message: "down" } })
    await expect(readHold("check-1")).rejects.toThrow("could not be read")
    db.state.handler = () => ({ data: [{ id: "check-1", held_state: "held", held_keys: ["a", "b"], held_sources: [{ source: "s", from: "output", held: true }] }], error: null })
    expect(await readHold("check-1")).toMatchObject({ keys: [], sources: [] })
  })

  it("readHoldStates: each check's state and how many copies are held, no key; none on a database without the columns or the table", async () => {
    db.state.handler = () => ({ data: [
      { id: "a", held_state: "held", held_sources: [{ source: "s1", from: "output", held: true }, { source: "s2", from: "stored", held: false }] },
      { id: "b", held_state: "held", held_sources: [{ source: "s3", from: "output", held: false }] },
      { id: "c", held_state: "none", held_sources: null },
    ], error: null })
    expect(await readHoldStates(["a", "b", "c", "a"])).toEqual(new Map([["a", { state: "held", heldCount: 1 }], ["b", { state: "held", heldCount: 0 }], ["c", { state: "none", heldCount: 0 }]]))
    db.state.handler = () => ({ data: null, error: { code: "42703", message: "no column" } })
    expect(await readHoldStates(["a"])).toEqual(new Map())
    db.state.handler = () => ({ data: null, error: { code: "42P01", message: "no table" } })
    expect(await readHoldStates(["a"])).toEqual(new Map())
  })
})

// The sweep takes NOW, but the copy step checks expiry against Date.now().
// Keep pending records live for both steps regardless of the test date.
const NOW = Date.parse("2026-12-20T12:00:00Z")
function useSweepClock() {
  vi.spyOn(Date, "now").mockReturnValue(NOW)
}

describe("sweepHeldContentCheckFiles", () => {
  beforeEach(useSweepClock)
  const KEY_A = `held/content-check/${JOB}/${"a".repeat(32)}/${JOB}.mp4`
  const KEY_B = `held/content-check/${OTHER_JOB}/${"b".repeat(32)}/${OTHER_JOB}.png`
  const STALE = new Date(NOW - HELD_PENDING_GRACE_MS - 1).toISOString()
  const pendingRow = (over: Record<string, unknown> = {}) => ({ id: "check-1", job_id: JOB, severe: false, held_state: "pending", held_keys: [KEY_A], held_sources: [{ source: `videos/${JOB}.mp4`, from: "output", held: null }], held_until: new Date(NOW + 86_400_000).toISOString(), held_attempt_at: STALE, ...over })
  const answer = (pending: unknown[], expired: unknown[]) => (call: Call) => {
    if (call.op === "update") return { data: [{ id: "x" }], error: null }
    if (isPendingRead(call)) return { data: pending, error: null }
    if (isExpiredRead(call)) return { data: expired, error: null }
    return { data: [], error: null }
  }

  it("switched off, nothing held: two bounded reads of this install's records, no copy, no bucket listing", async () => {
    h.config.CONTENT_CHECK_HOLD_FILES = "off"
    expect(await sweepHeldContentCheckFiles(NOW)).toEqual({ finished: 0, purged: 0, orphans: 0, errors: 0 })
    expect(db.calls.map((c) => [c.op, c.filters.find(([, col]) => col === "held_state")?.[2]])).toEqual([["select", ["pending"]], ["select", ["pending", "held"]]])
    expect(isPendingRead(db.calls[0]!) && isExpiredRead(db.calls[1]!)).toBe(true)
    for (const c of db.calls) {
      expect(c.filters).toEqual(expect.arrayContaining([["eq", "runtime_env", "env-a"], ["or", `held_attempt_at.is.null,held_attempt_at.lte.${new Date(NOW - HELD_PENDING_GRACE_MS).toISOString()}`, null]]))
    }
    expect(storage.listObjectsByPrefixWithMeta).not.toHaveBeenCalled()
    expect(held.copyObjectToHeldKey).not.toHaveBeenCalled()
  })

  it("switched off: a pending hold is still finished (claimed, deleted, purged), its files never copied", async () => {
    h.config.CONTENT_CHECK_HOLD_FILES = "off"
    db.state.handler = answer([pendingRow()], [])
    expect(await sweepHeldContentCheckFiles(NOW)).toMatchObject({ finished: 1, errors: 0 })
    expect(updates()[0]!.values).toEqual({ held_attempt_at: expect.any(String) })
    expect(updates()[0]!.filters).toEqual(expect.arrayContaining([["eq", "id", "check-1"], ["eq", "held_state", "pending"], ["eq", "held_attempt_at", STALE]]))
    expect(held.copyObjectToHeldKey).not.toHaveBeenCalled()
    expect(outputs.deleteOwnedObjects).toHaveBeenCalled()
    // No money in the sweep: the edge purge follows the deletes.
    expect(order(outputs.deleteOwnedObjects)).toBeLessThan(order(edge.purgeEdgeUrls))
    // The kept original found on the store record is planned (then deleted through its claim), and nothing is copied.
    const finished = updates().at(-1)!.values!
    expect(finished.held_state).toBe("held")
    expect(finished.held_sources).toEqual([{ source: `videos/${JOB}.mp4`, from: "output", held: false }, { source: MASTER, from: "stored", held: false }])
    expect(stores.discardStoredObjectsOfFailedJob).toHaveBeenCalled()
    expect(storage.listObjectsByPrefixWithMeta).not.toHaveBeenCalled()
  })

  it("on: a pending hold is finished with its copies; a severe record never is copied", async () => {
    db.state.handler = answer([pendingRow()], [])
    await sweepHeldContentCheckFiles(NOW)
    expect(held.copyObjectToHeldKey).toHaveBeenCalledWith(`videos/${JOB}.mp4`, KEY_A, expect.anything())
    vi.clearAllMocks()
    db.calls.length = 0
    db.state.handler = answer([pendingRow({ severe: true })], [])
    await sweepHeldContentCheckFiles(NOW)
    expect(held.copyObjectToHeldKey).not.toHaveBeenCalled()
    expect(outputs.deleteOwnedObjects).toHaveBeenCalled()
  })

  it("a record another finisher claimed is skipped; one that throws is counted and the others go on", async () => {
    db.state.handler = (call) => {
      if (call.op === "update" && "held_attempt_at" in (call.values ?? {}) && call.filters.some(([, c, v]) => c === "id" && v === "lost")) return { data: [], error: null }
      return answer([pendingRow({ id: "lost" }), pendingRow({ id: "bad", job_id: null, held_keys: ["not-a-held-key"] }), pendingRow({ id: "good" })], [])(call)
    }
    expect(await sweepHeldContentCheckFiles(NOW)).toMatchObject({ finished: 1, errors: 1 })
    expect(outputs.deleteOwnedObjects).toHaveBeenCalledTimes(1)
  })

  it("deletes an expired hold's files and marks it purged; a delete storage does not confirm leaves it held, claimed (it waits)", async () => {
    db.state.handler = answer([], [{ id: "check-1", job_id: JOB, held_state: "held", held_keys: [KEY_A], held_sources: [{ source: `videos/${JOB}.mp4`, from: "output", held: true }], held_until: new Date(NOW - 1).toISOString(), held_attempt_at: STALE }])
    expect(await sweepHeldContentCheckFiles(NOW)).toMatchObject({ purged: 1, errors: 0 })
    expect(held.deleteHeldObjects).toHaveBeenCalledWith([KEY_A])
    const expiredRead = db.calls.find(isExpiredRead)!
    expect(expiredRead.filters).toEqual(expect.arrayContaining([["eq", "runtime_env", "env-a"], ["in", "held_state", ["pending", "held"]], ["lt", "held_until", new Date(NOW).toISOString()]]))
    expect(updates().at(-1)!.values).toMatchObject({ held_state: "purged", held_purged_at: expect.any(String) })
    // A held record's public files are long gone: the purge deletes only the held ones.
    expect(outputs.deleteOwnedObjects).not.toHaveBeenCalled()
    db.calls.length = 0
    held.deleteHeldObjects.mockResolvedValueOnce({ deleted: [], notDeleted: [KEY_A], skipped: false })
    expect(await sweepHeldContentCheckFiles(NOW)).toMatchObject({ purged: 0, errors: 1 })
    // Claimed (so it waits the grace), never marked.
    expect(updates().every((u) => Object.keys(u.values!).join() === "held_attempt_at")).toBe(true)
  })

  it("an expired PENDING record: its public files deleted and purged at the edge, its held copies deleted, the record purged", async () => {
    db.state.handler = answer([], [pendingRow({ held_until: new Date(NOW - 1).toISOString(), held_sources: [{ source: `videos/${JOB}.mp4`, from: "output", held: true }] })])
    expect(await sweepHeldContentCheckFiles(NOW)).toMatchObject({ purged: 1, errors: 0, finished: 0 })
    expect(outputs.deleteOwnedObjects).toHaveBeenCalledWith(JOB, [expect.objectContaining({ key: `videos/${JOB}.mp4` })], { refundOwner: true })
    expect(edge.purgeEdgeUrls).toHaveBeenCalledWith([`https://cdn.test/videos/${JOB}.mp4`, `https://cdn.test/${MASTER}`], { signal: expect.any(AbortSignal) })
    expect(held.deleteHeldObjects).toHaveBeenCalledWith([KEY_A])
    const purged = updates().at(-1)!
    expect(purged.values).toMatchObject({ held_state: "purged" })
    expect(purged.filters).toEqual(expect.arrayContaining([["eq", "held_state", "pending"]]))
    expect(held.copyObjectToHeldKey).not.toHaveBeenCalled()
  })

  it("a database without the hold's table: nothing to do, and no error", async () => {
    db.state.handler = () => ({ data: null, error: { code: "PGRST205", message: "Could not find the table" } })
    expect(await sweepHeldContentCheckFiles(NOW)).toEqual({ finished: 0, purged: 0, orphans: 0, errors: 0 })
  })

  it("a database without the hold's columns: nothing to do, and no error", async () => {
    db.state.handler = () => ({ data: null, error: { code: "42703", message: "column held_state does not exist" } })
    h.listed = [{ key: KEY_A, lastModified: new Date(NOW - HELD_ORPHAN_AGE_MS - 1) }]
    expect(await sweepHeldContentCheckFiles(NOW)).toEqual({ finished: 0, purged: 0, orphans: 0, errors: 0 })
    expect(held.deleteHeldObjects).not.toHaveBeenCalled()
  })

  it("a deployment that deletes nothing: reads nothing", async () => {
    h.config.STORAGE_DELETES = "skip"
    expect(await sweepHeldContentCheckFiles(NOW)).toEqual({ finished: 0, purged: 0, orphans: 0, errors: 0 })
    expect(db.calls).toHaveLength(0)
  })

  it("on, once a day: deletes held files past the hold that no record of their job (any install's) names, and keeps the rest", async () => {
    const named = `held/content-check/${JOB}/${"c".repeat(32)}/${JOB}.mp4`
    const young = `held/content-check/${JOB}/${"d".repeat(32)}/${JOB}.mp4`
    h.listed = [
      { key: KEY_A, lastModified: new Date(NOW - HELD_ORPHAN_AGE_MS - 1) },
      { key: KEY_B, lastModified: new Date(NOW - HELD_ORPHAN_AGE_MS - 1) },
      { key: named, lastModified: new Date(NOW - HELD_ORPHAN_AGE_MS - 1) },
      { key: young, lastModified: new Date(NOW - 1_000) },
      { key: "held/content-check/not-a-job/x/y.png", lastModified: new Date(NOW - HELD_ORPHAN_AGE_MS - 1) },
    ]
    db.state.handler = (call) => (call.columns === "held_keys" ? { data: [{ held_keys: [named] }], error: null } : { data: [], error: null })
    expect(await sweepHeldContentCheckFiles(NOW)).toMatchObject({ orphans: 2, errors: 0 })
    expect(storage.listObjectsByPrefixWithMeta).toHaveBeenCalledWith("held/content-check/")
    expect(held.deleteHeldObjects).toHaveBeenCalledWith([KEY_A, KEY_B])
    const lookup = db.calls.find((c) => c.columns === "held_keys")!
    expect(lookup.filters.some(([, col]) => col === "runtime_env")).toBe(false)
    expect(lookup.filters).toEqual(expect.arrayContaining([["in", "job_id", [JOB, OTHER_JOB]], ["in", "held_state", ["pending", "held"]]]))
    held.deleteHeldObjects.mockClear()
    await sweepHeldContentCheckFiles(NOW + 3_600_000)
    expect(held.deleteHeldObjects).not.toHaveBeenCalled()
  })
})

describe("one runner at a time (the claim)", () => {
  beforeEach(useSweepClock)
  const KEY_A = `held/content-check/${JOB}/${"a".repeat(32)}/${JOB}.mp4`
  const STALE = new Date(NOW - HELD_PENDING_GRACE_MS - 1).toISOString()

  /** One record in a database that honours the claim's compare-and-set. */
  function oneRecord(): { attempt: () => string | null; steal: () => void } {
    const row: Record<string, unknown> = { id: "check-1", job_id: JOB, severe: false, runtime_env: "env-a", held_state: "pending", held_keys: [KEY_A], held_sources: [{ source: `videos/${JOB}.mp4`, from: "output", held: null }], held_until: new Date(NOW + 86_400_000).toISOString(), held_attempt_at: STALE }
    db.state.handler = (call) => {
      if (call.op === "select") return { data: row.held_state === "pending" && call.filters.some(([op]) => op === "gt") ? [{ ...row }] : [], error: null }
      const matches = call.filters.every(([op, col, v]) => (op === "eq" ? row[col] === v : op === "is" ? row[col] === null : true))
      if (!matches) return { data: [], error: null }
      Object.assign(row, call.values)
      return { data: [{ id: row.id }], error: null }
    }
    return { attempt: () => row.held_attempt_at as string | null, steal: () => void (row.held_attempt_at = "2099-01-01T00:00:00.000Z") }
  }

  it("two sweeps at once: exactly one claims the record, deletes and gives back once", async () => {
    oneRecord()
    const [a, b] = await Promise.all([sweepHeldContentCheckFiles(NOW), sweepHeldContentCheckFiles(NOW)])
    expect(a.finished + b.finished).toBe(1)
    expect(outputs.deleteOwnedObjects).toHaveBeenCalledTimes(1)
    expect(stores.discardStoredObjectsOfFailedJob).toHaveBeenCalledTimes(1)
  })

  it("a runner that loses the record during its copies deletes nothing, gives nothing back and marks nothing", async () => {
    const record = oneRecord()
    held.copyObjectToHeldKey.mockImplementationOnce(async (_source: string, key: string) => {
      record.steal()
      h.bucket.add(key)
      return { status: "copied", bytes: 5, contentType: "video/mp4" }
    })
    expect(await sweepHeldContentCheckFiles(NOW)).toMatchObject({ finished: 0 })
    expect(held.copyObjectToHeldKey).toHaveBeenCalledTimes(1)
    expect(outputs.deleteOwnedObjects).not.toHaveBeenCalled()
    expect(stores.discardStoredObjectsOfFailedJob).not.toHaveBeenCalled()
    expect(edge.purgeEdgeUrls).not.toHaveBeenCalled()
    expect(updates().some((u) => "held_state" in (u.values ?? {}))).toBe(false)
    expect(record.attempt()).toBe("2099-01-01T00:00:00.000Z")
  })

  it("a runner renews its claim before each copy and before the deleters, and marks under it", async () => {
    oneRecord()
    await sweepHeldContentCheckFiles(NOW)
    // The first claim, one renewal per copy (two files: the output and the kept original the store record names),
    // one before the deleters.
    expect(held.copyObjectToHeldKey).toHaveBeenCalledTimes(2)
    expect(claimWrites()).toHaveLength(4)
    const mark = updates().at(-1)!
    expect(mark.values).toMatchObject({ held_state: "held" })
    expect(mark.filters.some(([op, col]) => op === "eq" && col === "held_attempt_at")).toBe(true)
  })
})
