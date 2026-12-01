// @test-watches supabase/migrations/884_stored_file_names.sql supabase/migrations/886_stored_file_names_lookup.sql backend/src/server.ts
/**
 * The pass that records the file names of settled jobs, runs and app runs
 * (lib/stored-file-names/filler.ts). The database functions are taken as
 * their migration states them (884): a page claims rows (saying which one it
 * handed out large), `file_names_record` answers one outcome per entry,
 * `file_names_defer` backs rows off and answers how many,
 * `file_names_claim_large` gives a row a whole read did not read the one large
 * slot (or, refused, lets it go marked to be handed out only as large). The
 * read (a worker thread, names-thread.ts) is stubbed here; its own test runs it.
 */
import { readFileSync } from "node:fs"
import type { FastifyBaseLogger } from "fastify"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

vi.mock("../../supabase.js", () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: null, error: { message: "the test passes its own rpc" } })),
  },
}))

import {
  MAX_STORED_BYTES, PAGE, LEASE_SECONDS, SLICE_BYTES, SMALL_BATCH_STORED_BYTES, SMALL_ROW_STORED_BYTES, STORED_FILE_NAME_PLACES,
  storedFileNamesSettings, type StoredFileNamesSettings,
} from "../settings.js"
import { NamesJobKilled, NamesReadFailed, NamesReadUnavailable, type readNamesInThread } from "../names-thread.js"
import {
  __resetStoredFileNamesFillerForTests, fillStoredFileNamesOnce, releaseHeldClaims, startStoredFileNamesFiller, type HeldClaims,
} from "../filler.js"
import { UNREAD_LOOKUP_MAX_ROWS } from "../../deleted-job-deliverables.js"

type Place = (typeof STORED_FILE_NAME_PLACES)[number]
interface PageRow { row_id: string; queued_at: string; stored_bytes: number; attempts: number; version: string | null; large: boolean }
interface Entry { row_id: string; version: string | null; queued_at: string; names: string[]; too_large: boolean }

const KiB = 1024
/** The queue time of a row queued again by a write (a new claim of it). */
const REQUEUED_AT = "2026-11-30T11:00:00.654321+00:00"
const MiB = 1024 * KiB

const SETTINGS: StoredFileNamesSettings = { enabled: true, intervalMs: 30_000, pauseMs: 0, passStoredBytes: 64 * MiB, maxTextBytes: 7_654_321 }

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const row = (n: number, storedBytes: number, version: string | null = `page-v${n}`, attempts = 1): PageRow => ({
  // As PostgREST spells a timestamptz: microseconds, which a JS Date would drop.
  row_id: id(n), queued_at: `2026-11-30T10:00:00.${String(n).padStart(6, "0")}+00:00`, stored_bytes: storedBytes, attempts, version, large: false,
})
/** How the filler reads small rows: whole, in one call, with no claim (a whole read never renews one). */
const WHOLE = { sliced: false } as const
/** How the filler reads one large row: in slices, under its claim. */
const slicedHow = (r: PageRow, pauseMs = SETTINGS.pauseMs) => ({ sliced: true, claims: [{ queuedAt: r.queued_at, attempts: r.attempts }], sliceBytes: SLICE_BYTES, pauseMs })

/**
 * A database with the filler functions: unread rows per place, claimed a page
 * at a time, with at most ONE large row per page (as 884's page hands out one
 * large row at a time), and none while `slot.busy` (another process holds the
 * large claim). A row is large when stored at the small-row size or more, or
 * when marked (a refused upgrade marks it). A row answered `stale` is queued
 * again (its write's trigger), so the next page can hand it out again. An
 * upgrade is granted while the slot is free; refused, the row is marked and
 * let go (queued again, its next claim one attempt more), and `slot.onRefuse`
 * runs.
 */
function fakeDb() {
  const unread: Record<Place, PageRow[]> = { jobs: [], workflow_executions: [], app_runs: [] }
  const outcomes = new Map<string, string>()
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = []
  let failing: null | { fn: string; error: { code?: string; message: string } } = null
  /** Each row as last handed out, by place and id. */
  const handed = new Map<string, PageRow>()
  const marked = new Set<string>()
  const slot = { busy: false, onRefuse: () => {} }
  /** How many rows a back-off answers it backed off (by default every row named). */
  const deferred = { answer: (named: number): unknown => named }
  /** How many rows a release answers it let go (by default every row named). */
  const released = { answer: (named: number): unknown => named }
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    calls.push({ fn, args })
    if (failing && failing.fn === fn) return { data: null, error: failing.error }
    if (fn === "file_names_unread_page") {
      const place = args.p_place as Place
      const queue = unread[place]
      const page: PageRow[] = []
      let large = false
      for (let i = 0; i < queue.length && page.length < (args.p_limit as number);) {
        const isLarge = Number(queue[i]!.stored_bytes) >= SMALL_ROW_STORED_BYTES || marked.has(`${place}/${queue[i]!.row_id}`)
        if (isLarge && (large || slot.busy)) {
          i++
          continue
        }
        large ||= isLarge
        const out = { ...queue.splice(i, 1)[0]!, large: isLarge }
        handed.set(`${place}/${out.row_id}`, out)
        page.push(out)
      }
      return { data: page, error: null }
    }
    if (fn === "file_names_claim_large") {
      const key = `${args.p_place as string}/${args.p_row_id as string}`
      marked.add(key)
      if (!slot.busy) return { data: true, error: null }
      const was = handed.get(key)!
      unread[args.p_place as Place].push({ ...was, attempts: was.attempts + 1 })
      slot.onRefuse()
      return { data: false, error: null }
    }
    if (fn === "file_names_record") {
      const place = args.p_place as Place
      const entries = args.p_entries as Entry[]
      const answers = entries.map((e) => ({
        row_id: e.row_id,
        outcome: outcomes.get(e.row_id) ?? (e.version === null ? "gone" : e.too_large ? "too_large" : "stored"),
      }))
      for (const a of answers) {
        if (a.outcome !== "stale") continue
        const n = Number(a.row_id.slice(-12))
        // Its new claim's attempts differ from the first one's: a back-off must name the new claim.
        unread[place].push({ ...row(n, 1 * KiB, `page-v${n}`, 5), queued_at: REQUEUED_AT })
      }
      return { data: answers, error: null }
    }
    if (fn === "file_names_defer") {
      // As 884: one queue time and one attempts count per row, or it raises.
      const n = (args.p_row_ids as unknown[]).length
      if ((args.p_queued_ats as unknown[] | undefined)?.length !== n || (args.p_attempts as unknown[] | undefined)?.length !== n) {
        return { data: null, error: { code: "22023", message: "file_names_defer: each row needs the queue time and the attempts of its claim" } }
      }
      return { data: deferred.answer(n), error: null }
    }
    if (fn === "file_names_release") {
      // As 890: one queue time and one attempts count per row, or it raises.
      const n = (args.p_row_ids as unknown[]).length
      if ((args.p_queued_ats as unknown[] | undefined)?.length !== n || (args.p_attempts as unknown[] | undefined)?.length !== n) {
        return { data: null, error: { code: "22023", message: "file_names_release: each row needs the queue time and the attempts of its claim" } }
      }
      return { data: released.answer(n), error: null }
    }
    return { data: null, error: { message: `unexpected ${fn}` } }
  })
  return {
    unread,
    outcomes,
    calls,
    rpc,
    slot,
    marked,
    deferred,
    released,
    fail(fn: string, error: { code?: string; message: string }) {
      failing = { fn, error }
    },
    of: (fn: string) => calls.filter((c) => c.fn === fn).map((c) => c.args),
  }
}

/** A read that names one file per row, versioned by the read. */
const reader = () =>
  vi.fn<typeof readNamesInThread>(async (_place, rowIds) =>
    rowIds.map((rowId) => ({ rowId, version: `read-${rowId}`, names: [`${rowId}.png`], tooLarge: false })))

const logger = () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), trace: vi.fn(), fatal: vi.fn(), level: "info", silent: vi.fn(), child: vi.fn() }
  log.child.mockReturnValue(log)
  return log
}
const asLog = (log: ReturnType<typeof logger>) => log as unknown as FastifyBaseLogger

let db: ReturnType<typeof fakeDb>
let log: ReturnType<typeof logger>
beforeEach(() => {
  db = fakeDb()
  log = logger()
  __resetStoredFileNamesFillerForTests()
})

const run = (read: typeof readNamesInThread, settings: StoredFileNamesSettings = SETTINGS, sleep = vi.fn(async () => {})) =>
  fillStoredFileNamesOnce(asLog(log), settings, { rpc: db.rpc as never, read, sleep })

describe("the filler records the names a settled row holds", () => {
  it("fills_small_rows_in_batches", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 2 * KiB), row(3, 3 * KiB))
    const read = reader()
    const result = await run(read)
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith("jobs", [id(1), id(2), id(3)], SETTINGS.maxTextBytes, WHOLE)
    const records = db.of("file_names_record")
    expect(records).toHaveLength(1)
    expect(records[0]!.p_place).toBe("jobs")
    expect(records[0]!.p_entries).toEqual([1, 2, 3].map((n) => ({
      row_id: id(n), version: `read-${id(n)}`, queued_at: row(n, 0).queued_at, names: [`${id(n)}.png`], too_large: false,
    })))
    expect(result).toEqual({ filled: 3, tooLarge: 0, left: 0 })
  })

  it("claims each place a page at a time, with the lease", async () => {
    await run(reader())
    expect(db.of("file_names_unread_page")).toEqual(STORED_FILE_NAME_PLACES.map((p_place) => ({ p_place, p_limit: PAGE, p_lease_seconds: LEASE_SECONDS })))
  })

  it("splits small rows into batches of at most the batch's stored bytes", async () => {
    const each = 60 * KiB
    const count = Math.floor(SMALL_BATCH_STORED_BYTES / each) + 1
    for (let n = 1; n <= count; n++) db.unread.app_runs.push(row(n, each))
    const read = reader()
    const result = await run(read)
    expect(read.mock.calls.map((c) => c[1].length)).toEqual([count - 1, 1])
    for (const [, ids] of read.mock.calls) expect(ids.length * each).toBeLessThanOrEqual(SMALL_BATCH_STORED_BYTES)
    expect(result.filled).toBe(count)
  })

  it("large_row_alone_with_cap", async () => {
    db.unread.workflow_executions.push(row(1, 1 * KiB), row(2, 1 * MiB), row(3, 2 * KiB))
    const read = reader()
    await run(read)
    expect(read.mock.calls).toContainEqual(["workflow_executions", [id(2)], SETTINGS.maxTextBytes, slicedHow(row(2, 0))])
    expect(read.mock.calls).toContainEqual(["workflow_executions", [id(1), id(3)], SETTINGS.maxTextBytes, WHOLE])
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("a large row is read in slices, under its claim; small rows are read whole, with no claim", async () => {
    expect(SLICE_BYTES).toBe(8 * 1024 * 1024)
    db.unread.jobs.push(row(1, 1 * KiB), row(2, SMALL_ROW_STORED_BYTES), row(3, 2 * KiB), row(4, 3 * KiB, "page-v4", 2))
    const read = reader()
    await run(read, { ...SETTINGS, pauseMs: 250 })
    const calls = read.mock.calls.map((c) => ({ ids: c[1], options: c[3] }))
    expect(calls).toEqual([
      // The page's queued_at, as it came, for the claim's renewal; the pass's pause between slices.
      { ids: [id(2)], options: slicedHow(row(2, 0), 250) },
      // Whole: one call (a row it does not read takes the large slot before its slices: a call of its own).
      { ids: [id(4)], options: WHOLE },
      { ids: [id(1), id(3)], options: WHOLE },
    ])
  })

  it("the page's lane decides: a row it hands out large is read in slices whatever its stored size", async () => {
    // Marked by an earlier refused upgrade: small as stored, handed out as the one large row.
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 2 * KiB))
    db.marked.add(`jobs/${id(2)}`)
    const read = reader()
    await run(read)
    expect(read.mock.calls.map((c) => [c[1], c[3]])).toEqual([[[id(2)], slicedHow(row(2, 0))], [[id(1)], WHOLE]])
  })

  it.each([
    ["written between two slices", "row-changed", false],
    ["slices that do not move forward", "slice-loop", true],
  ] as const)("a large row %s is backed off, never too large", async (_label, reason, warned) => {
    db.unread.jobs.push(row(1, 500 * KiB, "page-v1", 3), row(2, 1 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async (_place, rowIds, _max, options) => {
      if (options.sliced) throw new NamesReadFailed(reason)
      return rowIds.map((rowId) => ({ rowId, version: `read-${rowId}`, names: [], tooLarge: false }))
    })
    const result = await run(read)
    // Its renewals and its back-off name its claim by the page's attempts.
    expect(read.mock.calls[0]![3]).toEqual(slicedHow(row(1, 0, "page-v1", 3)))
    expect(db.of("file_names_defer")).toEqual([{ p_place: "jobs", p_row_ids: [id(1)], p_queued_ats: [row(1, 0).queued_at], p_attempts: [3] }])
    const entries = db.of("file_names_record").flatMap((r) => r.p_entries as Entry[])
    expect(entries.map((e) => e.row_id)).toEqual([id(2)])
    expect(entries.some((e) => e.too_large)).toBe(false)
    expect(result).toEqual({ filled: 1, tooLarge: 0, left: 1 })
    expect(log.warn.mock.calls.some((c) => (c[0] as { error?: string })?.error === reason)).toBe(warned)
  })

  it("a large row answered too large on a later slice is recorded too large, with the read's version", async () => {
    db.unread.app_runs.push(row(1, 300 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async () => [{ rowId: id(1), version: "read-v9", names: null, tooLarge: true }])
    const result = await run(read)
    expect(db.of("file_names_record")[0]!.p_entries).toEqual([
      { row_id: id(1), version: "read-v9", queued_at: row(1, 0).queued_at, names: [], too_large: true },
    ])
    expect(result).toEqual({ filled: 0, tooLarge: 1, left: 0 })
  })

  it("a row of exactly the small-row size is read alone (the database's large rows start there)", async () => {
    db.unread.jobs.push(row(1, SMALL_ROW_STORED_BYTES), row(2, SMALL_ROW_STORED_BYTES - 1))
    const read = reader()
    await run(read)
    expect(read.mock.calls.map((c) => c[1])).toEqual(expect.arrayContaining([[id(1)], [id(2)]]))
  })

  it("over_stored_ceiling_recorded_too_large_unread", async () => {
    db.unread.jobs.push(row(1, 3 * MiB))
    const read = reader()
    const result = await run(read)
    expect(read).not.toHaveBeenCalled()
    expect(db.of("file_names_record")).toEqual([{
      p_place: "jobs",
      p_entries: [{ row_id: id(1), version: "page-v1", queued_at: row(1, 0).queued_at, names: [], too_large: true }],
    }])
    expect(result).toEqual({ filled: 0, tooLarge: 1, left: 0 })
  })

  it("a row of exactly the ceiling is still read", async () => {
    db.unread.jobs.push(row(1, MAX_STORED_BYTES))
    const read = reader()
    await run(read)
    expect(read).toHaveBeenCalledWith("jobs", [id(1)], SETTINGS.maxTextBytes, slicedHow(row(1, 0)))
  })

  it("a row gone at page time (no version) is recorded unread as it is, never given a version", async () => {
    // A gone row has no stored bytes to speak of; a large claim can be gone too.
    db.unread.jobs.push(row(1, 0, null), row(2, 100 * KiB, null), { ...row(3, 0, null), stored_bytes: null as never }, row(4, 1 * KiB))
    const read = reader()
    const result = await run(read)
    expect(read.mock.calls.map((c) => c[1])).toEqual([[id(4)]])
    const unread = db.of("file_names_record").flatMap((r) => r.p_entries as Entry[]).filter((e) => e.row_id !== id(4))
    expect(unread).toEqual([1, 2, 3].map((n) => ({ row_id: id(n), version: null, queued_at: row(n, 0).queued_at, names: [], too_large: true })))
    expect(result).toEqual({ filled: 1, tooLarge: 0, left: 0 })
  })

  it("a read answered too large (past the text cap) is recorded too large, with the read's version", async () => {
    db.unread.jobs.push(row(1, 100 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async () => [{ rowId: id(1), version: "read-v", names: null, tooLarge: true }])
    const result = await run(read)
    expect(db.of("file_names_record")[0]!.p_entries).toEqual([
      { row_id: id(1), version: "read-v", queued_at: row(1, 0).queued_at, names: [], too_large: true },
    ])
    expect(result).toEqual({ filled: 0, tooLarge: 1, left: 0 })
  })

  it("stale_counts_as_left", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB))
    db.outcomes.set(id(2), "stale")
    const result = await run(reader())
    expect(result).toEqual({ filled: 1, tooLarge: 0, left: 1 })
  })

  it("gone and in-flight rows are neither filled nor left", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB), row(3, 1 * KiB))
    db.outcomes.set(id(1), "gone")
    db.outcomes.set(id(2), "in_flight")
    expect(await run(reader())).toEqual({ filled: 1, tooLarge: 0, left: 0 })
  })

  it("a row the read did not return is left, and recorded with nothing", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async () => [{ rowId: id(1), version: "v1", names: [], tooLarge: false }])
    const result = await run(read)
    expect((db.of("file_names_record")[0]!.p_entries as Entry[]).map((e) => e.row_id)).toEqual([id(1)])
    expect(db.of("file_names_defer")).toEqual([])
    expect(result).toEqual({ filled: 1, tooLarge: 0, left: 1 })
  })
})

describe("a read that is killed or fails", () => {
  it.each(["memory", "timeout"] as const)("killed_extraction_too_large (%s)", async (why) => {
    db.unread.jobs.push(row(1, 500 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async () => {
      throw new NamesJobKilled(why)
    })
    const result = await run(read)
    expect(db.of("file_names_record")).toEqual([{
      p_place: "jobs",
      p_entries: [{ row_id: id(1), version: "page-v1", queued_at: row(1, 0).queued_at, names: [], too_large: true }],
    }])
    expect(db.of("file_names_defer")).toEqual([])
    expect(result).toEqual({ filled: 0, tooLarge: 1, left: 0 })
  })

  it("a killed batch backs every row off and is not read again in the pass", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB), row(3, 1 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async () => {
      throw new NamesJobKilled("memory")
    })
    const result = await run(read)
    expect(read.mock.calls.map((c) => c[1])).toEqual([[id(1), id(2), id(3)]])
    expect(db.of("file_names_defer")).toEqual([{ p_place: "jobs", p_row_ids: [id(1), id(2), id(3)], p_queued_ats: [1, 2, 3].map((n) => row(n, 0).queued_at), p_attempts: [1, 1, 1] }])
    expect(db.of("file_names_record")).toEqual([])
    expect(result).toEqual({ filled: 0, tooLarge: 0, left: 3 })
  })

  it("a small row claimed before (attempts over 1) is read alone, and too large only when killed alone", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB, "page-v2", 2), row(3, 1 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async (_place, rowIds) => {
      if (rowIds.includes(id(2))) throw new NamesJobKilled("timeout")
      return rowIds.map((rowId) => ({ rowId, version: `read-${rowId}`, names: [], tooLarge: false }))
    })
    const result = await run(read)
    expect(read.mock.calls.map((c) => c[1])).toEqual([[id(2)], [id(1), id(3)]])
    const entries = db.of("file_names_record").flatMap((r) => r.p_entries as Entry[])
    expect(entries.filter((e) => e.too_large)).toEqual([{ row_id: id(2), version: "page-v2", queued_at: row(2, 0).queued_at, names: [], too_large: true }])
    expect(db.of("file_names_defer")).toEqual([])
    expect(result).toEqual({ filled: 2, tooLarge: 1, left: 0 })
  })

  it.each([
    ["a failed read", () => new NamesReadFailed("http-500:57014")],
    ["a crashed worker", () => new NamesJobKilled("crashed")],
    ["anything else", () => new Error("boom")],
  ])("other_failure_backs_off: %s", async (_label, failure) => {
    db.unread.jobs.push(row(1, 200 * KiB), row(2, 300 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async (_place, rowIds) => {
      if (rowIds[0] === id(1)) throw failure()
      return rowIds.map((rowId) => ({ rowId, version: `read-${rowId}`, names: [], tooLarge: false }))
    })
    const result = await run(read)
    expect(db.of("file_names_defer")).toEqual([{ p_place: "jobs", p_row_ids: [id(1)], p_queued_ats: [row(1, 0).queued_at], p_attempts: [1] }])
    const entries = db.of("file_names_record").flatMap((r) => r.p_entries as Entry[])
    expect(entries.map((e) => e.row_id)).toEqual([id(2)])
    expect(entries.some((e) => e.too_large)).toBe(false)
    expect(result).toEqual({ filled: 1, tooLarge: 0, left: 1 })
  })

  it("a record call that fails backs its rows off and the pass goes on", async () => {
    db.unread.jobs.push(row(1, 1 * KiB))
    db.unread.app_runs.push(row(2, 1 * KiB))
    db.fail("file_names_record", { code: "57014", message: "canceling statement due to statement timeout" })
    const result = await run(reader())
    expect(db.of("file_names_defer")).toEqual([
      { p_place: "jobs", p_row_ids: [id(1)], p_queued_ats: [row(1, 0).queued_at], p_attempts: [1] },
      { p_place: "app_runs", p_row_ids: [id(2)], p_queued_ats: [row(2, 0).queued_at], p_attempts: [1] },
    ])
    expect(result).toEqual({ filled: 0, tooLarge: 0, left: 2 })
  })

  it("a back-off names each row's own claim: its page attempts, row by row", async () => {
    db.unread.jobs.push(row(1, 3 * MiB, "page-v1", 5), row(2, 3 * MiB, "page-v2", 1), row(3, 3 * MiB, "page-v3", 3))
    db.fail("file_names_record", { code: "57014", message: "canceling statement due to statement timeout" })
    await run(reader())
    // Over the ceiling, so large: one a page (as the database hands them out), each backed off by its own claim.
    expect(db.of("file_names_defer")).toEqual([
      { p_place: "jobs", p_row_ids: [id(1)], p_queued_ats: [row(1, 0).queued_at], p_attempts: [5] },
      { p_place: "jobs", p_row_ids: [id(2)], p_queued_ats: [row(2, 0).queued_at], p_attempts: [1] },
      { p_place: "jobs", p_row_ids: [id(3)], p_queued_ats: [row(3, 0).queued_at], p_attempts: [3] },
    ])
  })

  it("one back-off of several rows names each row's own claim", async () => {
    // Gone at page time (no version): recorded together in one call, which fails, so backed off together.
    db.unread.jobs.push(row(1, 0, null, 4), row(2, 0, null, 2))
    db.fail("file_names_record", { code: "57014", message: "canceling statement due to statement timeout" })
    await run(reader())
    expect(db.of("file_names_defer")).toEqual([{ p_place: "jobs", p_row_ids: [id(1), id(2)], p_queued_ats: [row(1, 0).queued_at, row(2, 0).queued_at], p_attempts: [4, 2] }])
  })

  it("a back-off sends each row's queued_at exactly as its page answered it, never through a Date", async () => {
    db.unread.jobs.push(row(7, 1 * KiB, "page-v7", 2), row(8, 1 * KiB), row(9, 1 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async () => {
      throw new NamesReadFailed("http-500:57014")
    })
    await run(read)
    const sent = db.of("file_names_defer").flatMap((d) => d.p_queued_ats as string[])
    expect(sent).toEqual([row(7, 0).queued_at, row(8, 0).queued_at, row(9, 0).queued_at])
    // The very strings the page answered: microseconds and offset kept (a Date would make them ".000Z").
    expect(sent[0]).toBe("2026-11-30T10:00:00.000007+00:00")
    expect(new Date(sent[0]!).toISOString()).not.toBe(sent[0])
  })

  it("a row a whole read did not read, upgraded, whose read in slices then fails is backed off alone (its large claim let go); the rest are recorded", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB), row(3, 1 * KiB))
    db.unread.app_runs.push(row(4, 1 * KiB), row(5, 1 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async (_place, rowIds, _max, how) => {
      if (how.sliced) {
        if (rowIds[0] === id(2)) throw new NamesReadFailed("http-500:57014")
        if (rowIds[0] === id(5)) throw new NamesReadFailed("row-changed")
        return [{ rowId: rowIds[0]!, version: `sliced-${rowIds[0]}`, names: [`n${rowIds[0]}.png`], tooLarge: false }]
      }
      return rowIds.map((rowId) => ([id(2), id(3), id(5)].includes(rowId) ? { rowId, notRead: true as const }
        : { rowId, version: `read-${rowId}`, names: [`${rowId}.png`], tooLarge: false }))
    })
    const result = await run(read)
    const entries = db.of("file_names_record").flatMap((r) => r.p_entries as Entry[])
    expect(entries.map((e) => e.row_id)).toEqual([id(1), id(3), id(4)])
    // Read in slices after its upgrade, with the version its slices answered.
    expect(entries.find((e) => e.row_id === id(3))).toEqual({ row_id: id(3), version: `sliced-${id(3)}`, queued_at: row(3, 0).queued_at, names: [`n${id(3)}.png`], too_large: false })
    expect(entries.some((e) => e.too_large)).toBe(false)
    expect(db.of("file_names_defer")).toEqual([
      { p_place: "jobs", p_row_ids: [id(2)], p_queued_ats: [row(2, 0).queued_at], p_attempts: [1] },
      { p_place: "app_runs", p_row_ids: [id(5)], p_queued_ats: [row(5, 0).queued_at], p_attempts: [1] },
    ])
    expect(result).toEqual({ filled: 3, tooLarge: 0, left: 2 })
    // A row written while it was read is ordinary churn; any other failure is warned, by its reason only.
    const warned = log.warn.mock.calls.map((c) => (c[0] as { error?: string })?.error)
    expect(warned).toContain("http-500:57014")
    expect(warned).not.toContain("row-changed")
  })

  it("a page call that fails ends the pass without throwing", async () => {
    db.fail("file_names_unread_page", { code: "08006", message: "connection failure" })
    expect(await run(reader())).toEqual({ filled: 0, tooLarge: 0, left: 0 })
    expect(log.warn).toHaveBeenCalledTimes(1)
  })

  it("a read that throws something odd never escapes the pass", async () => {
    db.unread.jobs.push(row(1, 1 * KiB))
    db.fail("file_names_defer", { message: "down" })
    const read = vi.fn<typeof readNamesInThread>(async () => {
      throw "not even an error"
    })
    await expect(run(read)).resolves.toEqual({ filled: 0, tooLarge: 0, left: 1 })
  })
})

describe("a row a whole read did not read: read whole and alone first, then the large slot", () => {
  /**
   * A read whose whole calls of several rows leave `crowded` and `huge` unread, whose whole call of one row leaves only
   * `huge` unread (a crowded row read alone answers `alone-<id>`), and whose sliced read answers `sliced-<id>`.
   */
  const readerWith = ({ crowded = [], huge = [] }: { crowded?: string[]; huge?: string[] }) =>
    vi.fn<typeof readNamesInThread>(async (_place, rowIds, _max, how) => {
      if (how.sliced) return [{ rowId: rowIds[0]!, version: `sliced-${rowIds[0]}`, names: [`s-${rowIds[0]}.png`], tooLarge: false }]
      return rowIds.map((rowId) => {
        if (huge.includes(rowId) || (rowIds.length > 1 && crowded.includes(rowId))) return { rowId, notRead: true as const }
        return { rowId, version: rowIds.length > 1 ? `read-${rowId}` : `alone-${rowId}`, names: [`${rowId}.png`], tooLarge: false }
      })
    })
  /** Not read by any whole call, alone or not: only slices read it. */
  const readerLeaving = (...huge: string[]) => readerWith({ huge })
  const upgradeOf = (r: PageRow, place: Place = "jobs") => ({
    p_place: place, p_row_id: r.row_id, p_queued_at: r.queued_at, p_attempts: r.attempts, p_lease_seconds: LEASE_SECONDS,
  })

  it("rows only crowded out of a batch are read whole and alone, never under the slot; a genuinely huge row still takes it", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB), row(3, 1 * KiB), row(4, 1 * KiB), row(5, 1 * KiB))
    const read = readerWith({ crowded: [id(2), id(3), id(4)], huge: [id(5)] })
    const result = await run(read)
    expect(read.mock.calls.map((c) => [c[1], c[3]])).toEqual([
      [[id(1), id(2), id(3), id(4), id(5)], WHOLE],
      // Each row the batch did not read, whole and alone: the crowded ones are read so, without the slot.
      [[id(2)], WHOLE], [[id(3)], WHOLE], [[id(4)], WHOLE], [[id(5)], WHOLE],
      // Only the one a call of its own could not read either asks for the slot, and is read in slices under it.
      [[id(5)], slicedHow(row(5, 0))],
    ])
    expect(db.of("file_names_claim_large")).toEqual([upgradeOf(row(5, 0))])
    const versions = db.of("file_names_record").flatMap((r) => (r.p_entries as Entry[]).map((e) => `${e.row_id.slice(-1)}:${e.version}`))
    expect(versions).toEqual([`1:read-${id(1)}`, `2:alone-${id(2)}`, `3:alone-${id(3)}`, `4:alone-${id(4)}`, `5:sliced-${id(5)}`])
    expect(db.of("file_names_defer")).toEqual([])
    expect(result).toEqual({ filled: 5, tooLarge: 0, left: 0 })
  })

  it("a row already read alone (claimed before) that its call could not read asks for the slot at once, never read alone twice", async () => {
    db.unread.jobs.push(row(1, 1 * KiB, "page-v1", 2))
    const read = readerLeaving(id(1))
    const result = await run(read)
    expect(read.mock.calls.map((c) => [c[1], c[3]])).toEqual([[[id(1)], WHOLE], [[id(1)], slicedHow(row(1, 0, "page-v1", 2))]])
    expect(db.of("file_names_claim_large")).toEqual([upgradeOf(row(1, 0, "page-v1", 2))])
    expect(result).toEqual({ filled: 1, tooLarge: 0, left: 0 })
  })

  it("the rows read are recorded; then a row no whole call reads is upgraded (by the page's queued_at as it came, and attempts), and read alone in slices under it and recorded", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB), row(3, 1 * KiB))
    const read = readerLeaving(id(2))
    const result = await run(read)
    expect(read.mock.calls.map((c) => [c[1], c[3]])).toEqual([[[id(1), id(2), id(3)], WHOLE], [[id(2)], WHOLE], [[id(2)], slicedHow(row(2, 0))]])
    expect(db.of("file_names_claim_large")).toEqual([upgradeOf(row(2, 0))])
    // The upgrade comes after the record of the rows read, and the row's own record right after its slices.
    expect(db.calls.map((c) => c.fn).slice(0, 4)).toEqual(["file_names_unread_page", "file_names_record", "file_names_claim_large", "file_names_record"])
    const records = db.of("file_names_record").map((r) => (r.p_entries as Entry[]).map((e) => [e.row_id, e.version]))
    expect(records).toEqual([[[id(1), `read-${id(1)}`], [id(3), `read-${id(3)}`]], [[id(2), `sliced-${id(2)}`]]])
    expect(db.of("file_names_defer")).toEqual([])
    expect(result).toEqual({ filled: 3, tooLarge: 0, left: 0 })
  })

  it("several rows not read take the slot in turn: each is recorded (letting it go) before the next asks for it", async () => {
    db.unread.app_runs.push(row(1, 1 * KiB), row(2, 1 * KiB), row(3, 1 * KiB))
    const read = readerLeaving(id(1), id(3))
    const result = await run(read)
    expect(db.calls.map((c) => c.fn).filter((fn) => fn !== "file_names_unread_page")).toEqual([
      "file_names_record", "file_names_claim_large", "file_names_record", "file_names_claim_large", "file_names_record",
    ])
    expect(db.of("file_names_claim_large")).toEqual([upgradeOf(row(1, 0), "app_runs"), upgradeOf(row(3, 0), "app_runs")])
    expect(result).toEqual({ filled: 3, tooLarge: 0, left: 0 })
  })

  it("refused (the slot is taken): not read now, not recorded, not backed off, never warned; left", async () => {
    db.slot.busy = true
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB), row(3, 1 * KiB))
    const read = readerLeaving(id(2))
    const result = await run(read)
    expect(db.of("file_names_claim_large")).toEqual([upgradeOf(row(2, 0))])
    expect(read.mock.calls.map((c) => c[1])).toEqual([[id(1), id(2), id(3)], [id(2)]])
    expect((db.of("file_names_record")[0]!.p_entries as Entry[]).map((e) => e.row_id)).toEqual([id(1), id(3)])
    expect(db.of("file_names_record")).toHaveLength(1)
    expect(db.of("file_names_defer")).toEqual([])
    expect(log.warn).not.toHaveBeenCalled()
    expect(result).toEqual({ filled: 2, tooLarge: 0, left: 1 })
  })

  it("refused, then handed out again in the same pass as the large row (the slot freed): read then, in slices under the page's claim, never backed off as seen twice", async () => {
    db.slot.busy = true
    db.slot.onRefuse = () => {
      db.slot.busy = false
    }
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB))
    const read = readerLeaving(id(2))
    const result = await run(read)
    // The page handed it out again, large, under a new claim (one attempt more): read in slices under that claim.
    expect(read.mock.calls.map((c) => [c[1], c[3]])).toEqual([[[id(1), id(2)], WHOLE], [[id(2)], WHOLE], [[id(2)], slicedHow(row(2, 0, "page-v2", 2))]])
    expect(db.of("file_names_claim_large")).toHaveLength(1)
    expect(db.of("file_names_defer")).toEqual([])
    const entries = db.of("file_names_record").flatMap((r) => r.p_entries as Entry[])
    expect(entries.map((e) => e.row_id)).toEqual([id(1), id(2)])
    // Counted once: filled, never also left.
    expect(result).toEqual({ filled: 2, tooLarge: 0, left: 0 })
  })

  it("refused, then handed out again small (a write queued it anew): backed off as any row seen twice in a pass, counted left once", async () => {
    db.slot.busy = true
    db.slot.onRefuse = () => {
      // The write that queues it anew drops the mark and the lane: small again.
      db.marked.delete(`jobs/${id(2)}`)
      db.slot.busy = false
    }
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB))
    const read = readerLeaving(id(2))
    const result = await run(read)
    expect(read.mock.calls.map((c) => c[1])).toEqual([[id(1), id(2)], [id(2)]])
    expect(db.of("file_names_defer")).toEqual([{ p_place: "jobs", p_row_ids: [id(2)], p_queued_ats: [row(2, 0).queued_at], p_attempts: [2] }])
    expect(result).toEqual({ filled: 1, tooLarge: 0, left: 1 })
  })

  it("an upgrade call that fails: nothing is backed off (its outcome unknown), its claim runs out; warned by its code", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB))
    db.fail("file_names_claim_large", { code: "57014", message: "canceling statement due to statement timeout" })
    const read = readerLeaving(id(2))
    const result = await run(read)
    expect(read.mock.calls.map((c) => c[1])).toEqual([[id(1), id(2)], [id(2)]])
    expect(db.of("file_names_defer")).toEqual([])
    expect(result).toEqual({ filled: 1, tooLarge: 0, left: 1 })
    expect(log.warn.mock.calls.map((c) => (c[0] as { error?: string })?.error)).toEqual(["57014"])
  })

  it("an upgrade whose function is missing stops the pass, logged once", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB))
    db.fail("file_names_claim_large", { code: "PGRST202", message: "Could not find the function public.file_names_claim_large" })
    const result = await run(readerLeaving(id(2)))
    expect(result).toEqual({ filled: 1, tooLarge: 0, left: 1 })
    expect(db.of("file_names_defer")).toEqual([])
    const missingLines = log.info.mock.calls.filter((c) => typeof c[0] === "string" && /no stored-file-names functions/.test(c[0]))
    expect(missingLines).toHaveLength(1)
  })
})

describe("a back-off's answer", () => {
  it("fewer rows backed off than named is logged, as counts only", async () => {
    db.unread.jobs.push(row(1, 1 * KiB), row(2, 1 * KiB), row(3, 1 * KiB))
    db.deferred.answer = () => 1
    const read = vi.fn<typeof readNamesInThread>(async () => {
      throw new NamesReadFailed("http-500:57014")
    })
    await run(read)
    const missed = log.info.mock.calls.filter((c) => (c[0] as { missed?: number })?.missed !== undefined)
    expect(missed.map((c) => c[0])).toEqual([{ place: "jobs", rows: 3, missed: 2 }])
    expect(JSON.stringify(missed)).not.toContain(id(1))
  })

  it("every row backed off, or an answer that is not a count: nothing logged, nothing thrown", async () => {
    for (const answer of [(n: number) => n, () => null, () => "x"]) {
      db = fakeDb()
      log = logger()
      db.unread.jobs.push(row(1, 1 * KiB))
      db.deferred.answer = answer
      const read = vi.fn<typeof readNamesInThread>(async () => {
        throw new NamesReadFailed("http-500:57014")
      })
      await expect(run(read)).resolves.toEqual({ filled: 0, tooLarge: 0, left: 1 })
      expect(log.info.mock.calls.filter((c) => (c[0] as { missed?: number })?.missed !== undefined)).toEqual([])
    }
  })
})

describe("a database without the filler functions yet", () => {
  it("missing_function_noop_once", async () => {
    db.fail("file_names_unread_page", { code: "PGRST202", message: "Could not find the function public.file_names_unread_page" })
    expect(await run(reader())).toEqual({ filled: 0, tooLarge: 0, left: 0 })
    expect(await run(reader())).toEqual({ filled: 0, tooLarge: 0, left: 0 })
    expect(db.of("file_names_unread_page")).toHaveLength(2)
    const logged = [...log.info.mock.calls, ...log.warn.mock.calls]
    expect(logged).toHaveLength(1)
  })

  it("a missing table is read the same way", async () => {
    db.fail("file_names_unread_page", { code: "42P01", message: 'relation "public.file_names_unread" does not exist' })
    expect(await run(reader())).toEqual({ filled: 0, tooLarge: 0, left: 0 })
    expect(log.warn).not.toHaveBeenCalled()
    expect(log.info).toHaveBeenCalledTimes(1)
  })

  it("a read whose function is missing stops the pass, logged once; the place's counts so far are still logged", async () => {
    db.unread.jobs.push(row(1, 100 * KiB), row(2, 1 * KiB))
    db.unread.app_runs.push(row(3, 1 * KiB))
    const read = vi.fn<typeof readNamesInThread>(async (_place, rowIds) => {
      if (rowIds.includes(id(1))) return [{ rowId: id(1), version: "v1", names: [], tooLarge: false }]
      throw new NamesReadUnavailable()
    })
    expect(await run(read)).toEqual({ filled: 1, tooLarge: 0, left: 1 })
    expect(read).toHaveBeenCalledTimes(2)
    expect(db.of("file_names_defer")).toEqual([])
    expect(log.info.mock.calls[0]![0]).toEqual({ place: "jobs", filled: 1, tooLarge: 0, left: 1 })
    await run(read)
    const missingLines = log.info.mock.calls.filter((c) => typeof c[0] === "string" && /no stored-file-names functions/.test(c[0]))
    expect(missingLines).toHaveLength(1)
  })
})

describe("pacing", () => {
  it("budget_stops_pass", async () => {
    // Two full pages of jobs, each page 200 rows of 10 KiB = 2000 KiB; a budget of one page stops after it.
    for (let n = 1; n <= PAGE * 2; n++) db.unread.jobs.push(row(n, 10 * KiB))
    db.unread.app_runs.push(row(9999, 1 * KiB))
    const result = await run(reader(), { ...SETTINGS, passStoredBytes: PAGE * 10 * KiB })
    expect(db.of("file_names_unread_page")).toEqual([{ p_place: "jobs", p_limit: PAGE, p_lease_seconds: LEASE_SECONDS }])
    expect(result.filled).toBe(PAGE)
  })

  it("pages a place until a page comes back empty", async () => {
    for (let n = 1; n <= PAGE + 1; n++) db.unread.jobs.push(row(n, 1 * KiB))
    const result = await run(reader())
    expect(db.of("file_names_unread_page").filter((a) => a.p_place === "jobs")).toHaveLength(3)
    expect(result.filled).toBe(PAGE + 1)
  })

  it("a queue of only large rows (one per page) is drained in one pass, until the budget stops it", async () => {
    for (let n = 1; n <= 10; n++) db.unread.workflow_executions.push(row(n, 100 * KiB))
    const read = reader()
    const all = await run(read)
    expect(read.mock.calls.map((c) => c[1])).toEqual(Array.from({ length: 10 }, (_, i) => [id(i + 1)]))
    expect(all).toEqual({ filled: 10, tooLarge: 0, left: 0 })
    // 11 calls: one per row, then the empty page that ends the place.
    expect(db.of("file_names_unread_page").filter((a) => a.p_place === "workflow_executions")).toHaveLength(11)

    db = fakeDb()
    for (let n = 1; n <= 10; n++) db.unread.workflow_executions.push(row(n, 100 * KiB))
    const budgeted = reader()
    const some = await run(budgeted, { ...SETTINGS, passStoredBytes: 450 * KiB })
    expect(budgeted).toHaveBeenCalledTimes(5)
    expect(some.filled).toBe(5)
    expect(db.of("file_names_unread_page").map((a) => a.p_place)).toEqual(["jobs", ...Array(5).fill("workflow_executions")])
  })

  it("a row handed out again in the pass is backed off first and never read twice; paging stops only on a page with nothing new", async () => {
    // 201 small rows: page 1 has 1..200, row 1 comes back stale (queued again at the tail);
    // page 2 has fresh 201 and re-seen 1; row 201 comes back stale; page 3 has only re-seen 201.
    for (let n = 1; n <= PAGE + 1; n++) db.unread.app_runs.push(row(n, 1 * KiB))
    db.outcomes.set(id(1), "stale")
    db.outcomes.set(id(PAGE + 1), "stale")
    const read = reader()
    const result = await run(read)
    const readIds = read.mock.calls.flatMap((c) => c[1])
    expect(readIds.filter((x) => x === id(1))).toHaveLength(1)
    expect(readIds.filter((x) => x === id(PAGE + 1))).toHaveLength(1)
    // Paging went on past the page that brought row 1 back with a fresh row, and stopped on the page with nothing new.
    expect(db.of("file_names_unread_page").filter((a) => a.p_place === "app_runs")).toHaveLength(3)
    // Each backed off by the claim it came back on (attempts 5), not by the first one's.
    expect(db.of("file_names_defer")).toEqual([
      { p_place: "app_runs", p_row_ids: [id(1)], p_queued_ats: [REQUEUED_AT], p_attempts: [5] },
      { p_place: "app_runs", p_row_ids: [id(PAGE + 1)], p_queued_ats: [REQUEUED_AT], p_attempts: [5] },
    ])
    // The re-seen row is backed off before the page's fresh row is read and recorded (a large one's claim is released first).
    const pages = db.calls.flatMap((c, i) => (c.fn === "file_names_unread_page" && c.args.p_place === "app_runs" ? [i] : []))
    expect(db.calls.slice(pages[1], pages[1]! + 3).map((c) => c.fn)).toEqual(["file_names_unread_page", "file_names_defer", "file_names_record"])
    // Each stale row counted once as left.
    expect(result).toEqual({ filled: PAGE - 1, tooLarge: 0, left: 2 })
  })

  it("starts at the place it is told to, and goes round the rest", async () => {
    await fillStoredFileNamesOnce(asLog(log), SETTINGS, { rpc: db.rpc as never, read: reader(), sleep: vi.fn(async () => {}), firstPlace: 1 })
    expect(db.of("file_names_unread_page").map((a) => a.p_place)).toEqual(["workflow_executions", "app_runs", "jobs"])
    db = fakeDb()
    await fillStoredFileNamesOnce(asLog(log), SETTINGS, { rpc: db.rpc as never, read: reader(), sleep: vi.fn(async () => {}), firstPlace: 5 })
    expect(db.of("file_names_unread_page").map((a) => a.p_place)).toEqual(["app_runs", "jobs", "workflow_executions"])
  })

  it("pauses between calls", async () => {
    db.unread.jobs.push(row(1, 1 * KiB))
    const sleep = vi.fn(async () => {})
    await run(reader(), { ...SETTINGS, pauseMs: 100 }, sleep)
    // page(jobs), read, record, page(jobs: empty), page(workflow_executions), page(app_runs): a pause before each call but the first.
    expect(sleep.mock.calls).toEqual([[100], [100], [100], [100], [100]])
  })

  it("logs counts per place, only when any is non-zero, and never a name", async () => {
    db.unread.jobs.push(row(1, 1 * KiB))
    await run(reader())
    expect(log.info).toHaveBeenCalledTimes(1)
    expect(log.info.mock.calls[0]![0]).toEqual({ place: "jobs", filled: 1, tooLarge: 0, left: 0 })
    expect(JSON.stringify(log.info.mock.calls)).not.toContain(".png")
  })
})

describe("settings", () => {
  it("settings_defaults_and_off", () => {
    const defaults = { enabled: true, intervalMs: 30_000, pauseMs: 100, passStoredBytes: 64 * MiB, maxTextBytes: 64 * MiB }
    expect(storedFileNamesSettings({})).toEqual(defaults)
    expect(storedFileNamesSettings({ STORED_FILE_NAMES_FILLER: "off" }).enabled).toBe(false)
    expect(storedFileNamesSettings({ STORED_FILE_NAMES_FILLER: " OFF " }).enabled).toBe(false)
    expect(storedFileNamesSettings({ STORED_FILE_NAMES_FILLER: "on" }).enabled).toBe(true)
    expect(storedFileNamesSettings({
      STORED_FILE_NAMES_FILLER: "maybe",
      STORED_FILE_NAMES_INTERVAL_MS: "soon",
      STORED_FILE_NAMES_PAUSE_MS: "-5",
      STORED_FILE_NAMES_PASS_STORED_BYTES: "1.5",
      STORED_FILE_NAMES_MAX_TEXT_BYTES: "0",
    })).toEqual(defaults)
    expect(storedFileNamesSettings({
      STORED_FILE_NAMES_INTERVAL_MS: "60000",
      STORED_FILE_NAMES_PAUSE_MS: "0",
      STORED_FILE_NAMES_PASS_STORED_BYTES: "1048576",
      STORED_FILE_NAMES_MAX_TEXT_BYTES: "33554432",
    })).toEqual({ enabled: true, intervalMs: 60_000, pauseMs: 0, passStoredBytes: 1_048_576, maxTextBytes: 33_554_432 })
  })

  it("refuses values outside their range (a text cap past what one worker can hold, an interval under a second)", () => {
    expect(storedFileNamesSettings({ STORED_FILE_NAMES_MAX_TEXT_BYTES: String(512 * MiB) }).maxTextBytes).toBe(64 * MiB)
    expect(storedFileNamesSettings({ STORED_FILE_NAMES_INTERVAL_MS: "10" }).intervalMs).toBe(30_000)
  })

  it("constants_match_sql", () => {
    const sql = (name: string) => readFileSync(new URL(`../../../../../supabase/migrations/${name}`, import.meta.url), "utf8")
    /** The SQL without its comments: a number written in a comment holds nothing. */
    const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "")
    /** `public.<fn>`'s statement: from its CREATE to the next statement's. */
    const statementOf = (text: string, fn: string) => {
      const start = text.search(new RegExp(`CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+public\\.${fn}\\s*\\(`, "i"))
      expect(start, `${fn} is defined`).toBeGreaterThanOrEqual(0)
      const next = text.slice(start + 1).search(/\nCREATE\s/i)
      return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next)
    }
    /** `n` as one side of a comparison. */
    const compared = (text: string, n: number) => new RegExp(`(?:[<>]=?|=)\\s*${n}(?![0-9])|(?<![0-9])${n}\\s*(?:[<>]=?|=)`).test(text)
    const m884 = code(sql("884_stored_file_names.sql"))
    expect(compared(statementOf(m884, "file_names_unread_page"), SMALL_ROW_STORED_BYTES), "the page compares stored bytes with the small-row size").toBe(true)
    expect(compared(statementOf(m884, "file_names_texts"), MAX_STORED_BYTES), "the texts compare stored bytes with the ceiling").toBe(true)
    const m886 = code(sql("886_stored_file_names_lookup.sql"))
    expect(compared(m886, MAX_STORED_BYTES), "the lookup compares stored bytes with the ceiling").toBe(true)
    // The load sums the unread rows' stored bytes only up to the number of rows past which the deletion waits without
    // asking the lookup (deleted-job-deliverables.ts): raised alone, the 16 MiB guard would read 0 bytes between them.
    // (The 16 MiB itself is the backend's alone: the database answers the bytes, the backend compares them.)
    expect(compared(statementOf(m886, "file_names_unread_load"), UNREAD_LOOKUP_MAX_ROWS), "the load sums bytes up to the deletion's row limit").toBe(true)
    expect(UNREAD_LOOKUP_MAX_ROWS).toBe(500)
    expect([SMALL_ROW_STORED_BYTES, SMALL_BATCH_STORED_BYTES, MAX_STORED_BYTES]).toEqual([65_536, 262_144, 2_097_152])
  })
})

describe("the cron", () => {
  it("off: no pass, a stop that does nothing", async () => {
    const env = process.env.STORED_FILE_NAMES_FILLER
    process.env.STORED_FILE_NAMES_FILLER = "off"
    try {
      const { supabase } = await import("../../supabase.js")
      const rpc = vi.mocked(supabase.rpc)
      rpc.mockClear()
      const stop = startStoredFileNamesFiller(asLog(log))
      await stop()
      expect(rpc).not.toHaveBeenCalled()
    } finally {
      if (env === undefined) delete process.env.STORED_FILE_NAMES_FILLER
      else process.env.STORED_FILE_NAMES_FILLER = env
    }
  })

  it("on: a pass at once, over every place", async () => {
    const { supabase } = await import("../../supabase.js")
    const rpc = vi.mocked(supabase.rpc)
    rpc.mockClear()
    rpc.mockImplementation((async () => ({ data: [], error: null })) as never)
    const stop = startStoredFileNamesFiller(asLog(log))
    try {
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(3), { timeout: scaledTimeout(5_000) })
      expect(rpc.mock.calls.map((c) => [c[0], (c[1] as { p_place: string }).p_place])).toEqual(
        STORED_FILE_NAME_PLACES.map((place) => ["file_names_unread_page", place]),
      )
    } finally {
      await stop()
    }
  })

  it("each pass starts at the next place", async () => {
    const { supabase } = await import("../../supabase.js")
    const rpc = vi.mocked(supabase.rpc)
    rpc.mockClear()
    rpc.mockImplementation((async () => ({ data: [], error: null })) as never)
    const env = { interval: process.env.STORED_FILE_NAMES_INTERVAL_MS, pause: process.env.STORED_FILE_NAMES_PAUSE_MS }
    process.env.STORED_FILE_NAMES_INTERVAL_MS = "1000"
    process.env.STORED_FILE_NAMES_PAUSE_MS = "0"
    const stop = startStoredFileNamesFiller(asLog(log))
    try {
      await vi.waitFor(() => expect(rpc.mock.calls.length).toBeGreaterThanOrEqual(6), { timeout: scaledTimeout(10_000) })
      const places = rpc.mock.calls.slice(0, 6).map((c) => (c[1] as { p_place: string }).p_place)
      expect(places).toEqual(["jobs", "workflow_executions", "app_runs", "workflow_executions", "app_runs", "jobs"])
    } finally {
      await stop()
      for (const [key, value] of [["STORED_FILE_NAMES_INTERVAL_MS", env.interval], ["STORED_FILE_NAMES_PAUSE_MS", env.pause]] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  }, scaledTimeout(15_000))

  it("the stop ends a pass at its next call and waits for it", async () => {
    const { supabase } = await import("../../supabase.js")
    const rpc = vi.mocked(supabase.rpc)
    rpc.mockClear()
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    rpc.mockImplementation((async () => {
      await held
      return { data: [], error: null }
    }) as never)
    const stop = startStoredFileNamesFiller(asLog(log))
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1), { timeout: scaledTimeout(5_000) })
    const stopping = stop()
    release()
    await stopping
    expect(rpc).toHaveBeenCalledTimes(1)
  })
})

/** Something to wait on until `open` is called. */
const gate = () => {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

/**
 * The cron on the fake database, no pause between calls. `blocks` picks the
 * reads that are still going when the stop comes: each waits for the stop to
 * end its worker (as `stopNamesThread` ends a read in progress), then fails
 * as a terminated worker does. Every other read names nothing, unless
 * `answer` says otherwise.
 */
function startOnDb(
  blocks: (place: Place, rowIds: string[], how: Parameters<typeof readNamesInThread>[3]) => boolean,
  answer: typeof readNamesInThread = async (_place, rowIds) => rowIds.map((rowId) => ({ rowId, version: `read-${rowId}`, names: [], tooLarge: false })),
  extra: { passWaitMs?: number; releaseWaitMs?: number } = {},
) {
  const worker = gate()
  const stopReads = vi.fn(async () => worker.open())
  const read = vi.fn<typeof readNamesInThread>(async (place, rowIds, maxTextBytes, how) => {
    if (!blocks(place as Place, rowIds, how)) return answer(place, rowIds, maxTextBytes, how)
    await worker.opened
    throw new NamesJobKilled("crashed")
  })
  const env = process.env.STORED_FILE_NAMES_PAUSE_MS
  process.env.STORED_FILE_NAMES_PAUSE_MS = "0"
  try {
    const stop = startStoredFileNamesFiller(asLog(log), { rpc: db.rpc as never, read, stopReads, ...extra })
    return { stop, read, stopReads }
  } finally {
    if (env === undefined) delete process.env.STORED_FILE_NAMES_PAUSE_MS
    else process.env.STORED_FILE_NAMES_PAUSE_MS = env
  }
}

/** A release's arguments for `rows` of `place`, each by its own claim as its page answered it. */
const releaseOf = (place: Place, ...rows: PageRow[]) => ({
  p_place: place, p_row_ids: rows.map((r) => r.row_id), p_queued_ats: rows.map((r) => r.queued_at), p_attempts: rows.map((r) => r.attempts),
})

describe("a stop hands back the claims the process still holds", () => {
  it("a stop mid-read hands back every claim still held, by the exact claim its page answered: nothing recorded, nothing backed off", async () => {
    const large = row(1, 128 * KiB)
    const small = row(2, 1 * KiB)
    db.unread.jobs.push(large, small)
    const { stop, read, stopReads } = startOnDb(() => true)
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1), { timeout: scaledTimeout(5_000) })
    // Mid-read of the large row, in slices under its claim (the one large slot).
    expect(read.mock.calls[0]![1]).toEqual([large.row_id])
    expect(read.mock.calls[0]![3]).toEqual(slicedHow(large))
    await stop()
    expect(stopReads).toHaveBeenCalledTimes(1)
    expect(db.of("file_names_release")).toEqual([releaseOf("jobs", large, small)])
    expect(db.of("file_names_record")).toEqual([])
    expect(db.of("file_names_defer")).toEqual([])
    expect(read).toHaveBeenCalledTimes(1)
    expect(db.calls.at(-1)!.fn).toBe("file_names_release")
    expect(log.info).toHaveBeenCalledWith({ rows: 2, released: 2, missed: 0 }, "[stored-file-names] handed claims back on stop")
    // Counts only: no row id in any log line.
    expect(JSON.stringify([...log.info.mock.calls, ...log.warn.mock.calls])).not.toContain(large.row_id)
  })

  it("rows the database has answered for (recorded, backed off) are not handed back: a back-off is never ended", async () => {
    const recorded = row(1, 1 * KiB)
    const backedOff = row(2, 1 * KiB, "page-v2", 2)
    db.unread.jobs.push(recorded, backedOff)
    const reading = [row(4, 1 * KiB), row(5, 2 * KiB)]
    db.unread.workflow_executions.push(...reading)
    const { stop, read } = startOnDb((place) => place === "workflow_executions", async (_place, rowIds) => {
      if (rowIds.includes(backedOff.row_id)) throw new NamesReadFailed("network")
      return rowIds.map((rowId) => ({ rowId, version: `read-${rowId}`, names: [], tooLarge: false }))
    })
    await vi.waitFor(() => expect(read.mock.calls.some((c) => c[0] === "workflow_executions")).toBe(true), { timeout: scaledTimeout(5_000) })
    await stop()
    expect(db.of("file_names_record").map((a) => (a.p_entries as Entry[]).map((e) => e.row_id))).toEqual([[recorded.row_id]])
    expect(db.of("file_names_defer")).toEqual([releaseOf("jobs", backedOff)])
    expect(db.of("file_names_release")).toEqual([releaseOf("workflow_executions", ...reading)])
  })

  it("a back-off still being asked for when the stop hands back is not named: the release cannot land after it and end it", async () => {
    const failing = row(2, 1 * KiB, "page-v2", 2)
    db.unread.jobs.push(failing)
    // The back-off never answers in time (slow, or its answer lost).
    const rpc = vi.fn((fn: string, args: Record<string, unknown>) =>
      fn === "file_names_defer" ? new Promise(() => {}) : db.rpc(fn, args))
    const read = vi.fn<typeof readNamesInThread>(async () => {
      throw new NamesReadFailed("network")
    })
    const env = process.env.STORED_FILE_NAMES_PAUSE_MS
    process.env.STORED_FILE_NAMES_PAUSE_MS = "0"
    let stop: () => Promise<void>
    try {
      stop = startStoredFileNamesFiller(asLog(log), { rpc: rpc as never, read, stopReads: async () => {}, passWaitMs: 20, releaseWaitMs: 20 })
    } finally {
      if (env === undefined) delete process.env.STORED_FILE_NAMES_PAUSE_MS
      else process.env.STORED_FILE_NAMES_PAUSE_MS = env
    }
    await vi.waitFor(() => expect(rpc.mock.calls.some((c) => c[0] === "file_names_defer")).toBe(true), { timeout: scaledTimeout(5_000) })
    await stop()
    expect(rpc.mock.calls.filter((c) => c[0] === "file_names_release")).toEqual([])
  })

  it("a row refused the large slot is let go by the database: never handed back", async () => {
    const refused = row(1, 1 * KiB, "page-v1", 2)
    db.unread.jobs.push(refused)
    db.slot.busy = true
    const reading = row(4, 1 * KiB)
    db.unread.workflow_executions.push(reading)
    const { stop, read } = startOnDb((place) => place === "workflow_executions", async (_place, rowIds) => rowIds.map((rowId) => ({ rowId, notRead: true as const })))
    await vi.waitFor(() => expect(read.mock.calls.some((c) => c[0] === "workflow_executions")).toBe(true), { timeout: scaledTimeout(5_000) })
    await stop()
    expect(db.of("file_names_claim_large")).toHaveLength(1)
    expect(db.of("file_names_release")).toEqual([releaseOf("workflow_executions", reading)])
  })

  it("a row granted the large slot is handed back mid-read, by its page's claim (the slot freed for the next page)", async () => {
    const upgraded = row(1, 1 * KiB, "page-v1", 2)
    db.unread.jobs.push(upgraded)
    // Its whole read does not read it; its read in slices, under the slot, is still going when the stop comes.
    const { stop, read } = startOnDb((_place, _rowIds, how) => how.sliced,
      async (_place, rowIds) => rowIds.map((rowId) => ({ rowId, notRead: true as const })))
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2), { timeout: scaledTimeout(5_000) })
    expect(read.mock.calls[1]![3]).toEqual(slicedHow(upgraded))
    await stop()
    expect(db.of("file_names_claim_large")).toHaveLength(1)
    expect(db.of("file_names_release")).toEqual([releaseOf("jobs", upgraded)])
    expect(db.of("file_names_defer")).toEqual([])
  })

  it("a claim an earlier pass left (a row the read did not return) is handed back too", async () => {
    const left = row(1, 1 * KiB)
    db.unread.jobs.push(left)
    const { stop, read, stopReads } = startOnDb(() => false, async () => [])
    // The whole pass: jobs twice (the second empty), then the other places.
    await vi.waitFor(() => expect(db.of("file_names_unread_page")).toHaveLength(4), { timeout: scaledTimeout(5_000) })
    expect(read).toHaveBeenCalledTimes(1)
    await stop()
    expect(db.of("file_names_release")).toEqual([releaseOf("jobs", left)])
    expect(stopReads.mock.calls.length).toBeLessThanOrEqual(1)
  })

  it("a claim an earlier pass left is held only until its lease would have run out", async () => {
    const claim = { queuedAt: "2026-11-30T10:00:00.000001+00:00", attempts: 1 }
    const held: HeldClaims = new Map([
      ["jobs/old", { place: "jobs", rowId: "old", claim, since: Date.now() - LEASE_SECONDS * 1000 - 1 }],
      ["jobs/new", { place: "jobs", rowId: "new", claim, since: Date.now() - 1_000 }],
    ])
    await fillStoredFileNamesOnce(asLog(log), SETTINGS, { rpc: db.rpc as never, read: reader(), held })
    expect([...held.keys()]).toEqual(["jobs/new"])
  })

  it("the stop is one stop: called again (SIGTERM, then the server's onClose), it hands back once", async () => {
    db.unread.jobs.push(row(1, 1 * KiB))
    const { stop, read, stopReads } = startOnDb(() => true)
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1), { timeout: scaledTimeout(5_000) })
    const first = stop()
    expect(stop()).toBe(first)
    await first
    await stop()
    expect(stopReads).toHaveBeenCalledTimes(1)
    expect(db.of("file_names_release")).toHaveLength(1)
  })

  it("the server starts the stop on SIGTERM before its workers close (a worker running a job holds its close open), awaits it before app.close(), and its onClose hook asks again", () => {
    const server = readFileSync(new URL("../../../server.ts", import.meta.url), "utf8")
    const shutdown = server.slice(server.indexOf("const shutdown = async () => {"), server.indexOf('process.on("SIGTERM", shutdown)'))
    const started = shutdown.indexOf("const storedFileNamesStopped = stopStoredFileNamesFiller?.()")
    expect(started).toBeGreaterThan(-1)
    expect(started).toBeLessThan(shutdown.indexOf("await orchestratorWorker.close()"))
    expect(shutdown.indexOf("await storedFileNamesStopped")).toBeGreaterThan(started)
    expect(shutdown.indexOf("await storedFileNamesStopped")).toBeLessThan(shutdown.indexOf("await app.close()"))
    expect(server).toMatch(/app\.addHook\("onClose", async \(\) => \{ await stopStoredFileNamesFiller\?\.\(\) \}\)/)
  })

  it("a pass that does not end in time is not waited for: what it holds is handed back beside it, the stop bounded", async () => {
    const stuck = row(1, 1 * KiB)
    db.unread.jobs.push(stuck)
    // A read that does not end when its worker is stopped.
    const never = new Promise<never>(() => {})
    const { stop, read } = startOnDb(() => false, () => never, { passWaitMs: 20, releaseWaitMs: 20 })
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1), { timeout: scaledTimeout(5_000) })
    const t0 = performance.now()
    await stop()
    expect(performance.now() - t0).toBeLessThan(scaledTimeout(2_000))
    expect(db.of("file_names_release")).toEqual([releaseOf("jobs", stuck)])
  })
})

describe("handing claims back (file_names_release)", () => {
  const heldOf = (...rows: Array<[Place, PageRow]>): HeldClaims =>
    new Map(rows.map(([place, r]) => [`${place}/${r.row_id}`, { place, rowId: r.row_id, claim: { queuedAt: r.queued_at, attempts: r.attempts }, since: Date.now() }]))

  it("one call per place, each row by its own claim; the held set emptied; fewer released than named is counted only", async () => {
    const [a, b, c] = [row(1, 1 * KiB), row(2, 1 * KiB, "page-v2", 3), row(3, 1 * KiB)]
    const held = heldOf(["jobs", a], ["jobs", b], ["app_runs", c])
    db.released.answer = (named) => named - 1
    await releaseHeldClaims(asLog(log), held, db.rpc as never, scaledTimeout(1_000))
    expect(db.of("file_names_release")).toEqual([releaseOf("jobs", a, b), releaseOf("app_runs", c)])
    expect(held.size).toBe(0)
    expect(log.info).toHaveBeenCalledWith({ rows: 3, released: 1, missed: 2 }, "[stored-file-names] handed claims back on stop")
  })

  it("nothing held: no call, nothing logged", async () => {
    await releaseHeldClaims(asLog(log), new Map(), db.rpc as never, 20)
    expect(db.calls).toEqual([])
    expect(log.info).not.toHaveBeenCalled()
  })

  it("a database without the function yet: the claims run out instead, logged as info", async () => {
    db.fail("file_names_release", { code: "PGRST202", message: "Could not find the function public.file_names_release" })
    await releaseHeldClaims(asLog(log), heldOf(["jobs", row(1, 1 * KiB)]), db.rpc as never, scaledTimeout(1_000))
    expect(log.info).toHaveBeenCalledWith({ rows: 1 }, "[stored-file-names] the database has no file_names_release yet; the claims run out instead")
    expect(log.warn).not.toHaveBeenCalled()
  })

  it("a failure is logged by its code and counts, never its message; a call that throws is counted too; nothing is thrown", async () => {
    const message = "a message that quotes 00000000-0000-4000-8000-000000000001.png"
    db.fail("file_names_release", { code: "57014", message })
    await releaseHeldClaims(asLog(log), heldOf(["jobs", row(1, 1 * KiB)]), db.rpc as never, scaledTimeout(1_000))
    expect(log.warn).toHaveBeenCalledWith({ rows: 1, released: 0, failed: 1, error: "57014" }, "[stored-file-names] handing some claims back failed; those run out instead")
    const throwing = vi.fn(async () => {
      throw new TypeError("fetch failed")
    })
    await releaseHeldClaims(asLog(log), heldOf(["app_runs", row(2, 1 * KiB)]), throwing as never, scaledTimeout(1_000))
    expect(log.warn).toHaveBeenLastCalledWith({ rows: 1, released: 0, failed: 1, error: "TypeError" }, "[stored-file-names] handing some claims back failed; those run out instead")
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain(message)
  })

  it("a release the database does not answer in time ends the wait: bounded, logged as counts", async () => {
    const hanging = vi.fn(() => new Promise(() => {}))
    const t0 = performance.now()
    await releaseHeldClaims(asLog(log), heldOf(["jobs", row(1, 1 * KiB)]), hanging as never, 20)
    expect(performance.now() - t0).toBeLessThan(scaledTimeout(2_000))
    expect(log.warn).toHaveBeenCalledWith({ rows: 1, released: 0, waitedMs: 20 }, "[stored-file-names] handing claims back did not finish in time; the rest run out instead")
  })
})
