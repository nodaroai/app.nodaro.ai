import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"

// ---------------------------------------------------------------------------
// A storage delete that failed (decided 2026-10-08, rounds 11 and 12): every
// path records it in `storage_delete_retries` (migration 496) through the
// funnel (lib/storage-delete.ts), and a daily pass — every edition — retries
// it at most MAX_DELETE_RETRIES times, then logs and gives up.
// ---------------------------------------------------------------------------

const h = vi.hoisted(() => {
  type Answer = { data: unknown; error: unknown }
  const state = {
    selectAnswers: [] as Answer[],
    /** What the claim returns; by default every row the last read returned (no other pass took any). */
    claimAnswers: [] as Answer[],
    lastRead: [] as unknown[],
    upsertAnswer: { data: null, error: null } as Answer,
    /** Answers for the next upserts, in order, before `upsertAnswer`. */
    upsertAnswers: [] as Answer[],
    /** The columns each claim asked back. */
    claimColumns: [] as string[],
    /** The filters each read asked beyond the usual ones (a source left out). */
    readFilters: [] as unknown[][],
    updateAnswer: { data: null, error: null } as Answer,
    deleteAnswer: { data: null, error: null } as Answer,
    upserts: [] as Array<{ rows: unknown; opts: unknown }>,
    claims: [] as Array<{ values: Record<string, unknown>; keys: unknown; filters: unknown[][] }>,
    /** A counted failure: its values, the key, and the second filter (column and value). */
    updates: [] as Array<{ values: Record<string, unknown>; key: unknown; matchCol: string; matchValue: unknown }>,
    /** When set, the claim and the counted failure apply to this table, as the database would. */
    table: undefined as Map<string, Record<string, unknown>> | undefined,
    deletes: [] as unknown[],
    deleteFilters: [] as Array<{ key: unknown; failedAt: unknown }>,
    storageConfigured: true,
  }
  const resolved = (a: Answer) => ({ then: (r: (v: Answer) => void) => r(a) })
  const from = vi.fn((table: string) => {
    if (table !== "storage_delete_retries") throw new Error(`unexpected table ${table}`)
    const read: Record<string, unknown> = {}
    /** The source a read leaves out (`.neq("source", …)`), as the database would. */
    let readWithout: unknown
    const sourceIsNot = (source: unknown) => (r: unknown) => source === undefined || (r as { source?: unknown } | null)?.source !== source
    read.is = vi.fn(() => read)
    read.neq = vi.fn((col: string, value: unknown) => {
      state.readFilters.push(["neq", col, value])
      if (col === "source") readWithout = value
      return read
    })
    read.or = vi.fn(() => read)
    read.order = vi.fn(() => read)
    read.limit = vi.fn(() => {
      const canned = state.selectAnswers.shift() ?? { data: [], error: null }
      const answer = Array.isArray(canned.data) ? { ...canned, data: canned.data.filter(sourceIsNot(readWithout)) } : canned
      state.lastRead = (answer.data as unknown[] | null) ?? []
      return resolved(answer)
    })
    return {
      select: vi.fn(() => read),
      upsert: vi.fn((rows: unknown, opts: unknown) => {
        state.upserts.push({ rows, opts })
        return resolved(state.upsertAnswers.shift() ?? state.upsertAnswer)
      }),
      update: vi.fn((values: Record<string, unknown>) => {
        // A claim: update(...).in(r2_key).is(...).or(...).select(...)
        // A counted failure: update(...).eq(r2_key).eq(last_attempt_at)
        const filters: unknown[][] = []
        const claim: Record<string, unknown> = {}
        /** The source a claim leaves out, and the keys it names: applied when it runs (`select`). */
        let claimWithout: unknown
        let claimKeys: string[] = []
        claim.is = vi.fn((...a: unknown[]) => { filters.push(["is", ...a]); return claim })
        claim.neq = vi.fn((...a: unknown[]) => {
          filters.push(["neq", ...a])
          if (a[0] === "source") claimWithout = a[1]
          return claim
        })
        claim.or = vi.fn((...a: unknown[]) => { filters.push(["or", ...a]); return claim })
        claim.select = vi.fn((columns: string) => {
          state.claimColumns.push(columns)
          for (const k of claimKeys) {
            const r = state.table?.get(k)
            if (r && sourceIsNot(claimWithout)(r)) state.table!.set(k, { ...r, ...values })
          }
          const answer = state.claimAnswers.shift() ?? { data: state.lastRead.filter(sourceIsNot(claimWithout)), error: null }
          return resolved(answer)
        })
        return {
          in: vi.fn((_col: string, keys: unknown) => {
            state.claims.push({ values, keys, filters })
            claimKeys = keys as string[]
            return claim
          }),
          eq: vi.fn((_col: string, key: unknown) => ({
            eq: vi.fn((matchCol: string, matchValue: unknown) => {
              state.updates.push({ values, key, matchCol, matchValue })
              const r = state.table?.get(key as string)
              if (r && r[matchCol] === matchValue) state.table!.set(key as string, { ...r, ...values })
              return resolved(state.updateAnswer)
            }),
          })),
        }
      }),
      delete: vi.fn(() => ({
        eq: vi.fn((_col: string, key: unknown) => ({
          eq: vi.fn((_c: string, failedAt: unknown) => {
            state.deletes.push(key)
            state.deleteFilters.push({ key, failedAt })
            return resolved(state.deleteAnswer)
          }),
        })),
      })),
    }
  })
  return {
    state,
    from,
    /**
     * Mutable: a test sets STORAGE_DELETES or DELETED_JOB_FILE_REMOVAL on it, and
     * beforeEach resets both. The removal of a deleted job's result files is on
     * here (a deployment that never set it has it off: the tests of that are
     * named so).
     */
    config: { R2_PUBLIC_URL: "https://cdn.example.com", STORAGE_DELETES: "on", DELETED_JOB_FILE_REMOVAL: "on" },
    batchDeleteFromR2: vi.fn(),
    deleteFromR2: vi.fn(),
    headR2Object: vi.fn(),
    keysHeldByOtherLibraryRows: vi.fn(),
    deletableKeys: vi.fn(),
    blankUrlsInEveryJobOutput: vi.fn(),
    urlsLinkedByJobsSince: vi.fn(),
    deliverablesStillInUse: vi.fn(),
  }
})

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: h.from } }))
vi.mock("@/lib/storage.js", () => ({
  batchDeleteFromR2: h.batchDeleteFromR2,
  deleteFromR2: h.deleteFromR2,
  headR2Object: h.headR2Object,
  isStorageConfigured: () => h.state.storageConfigured,
  isUncountedObject: (key: string, metadata?: Record<string, string>) => metadata?.["nodaro-uncounted"] === key,
}))
const usage = vi.hoisted(() => ({ calls: [] as Array<[string, number]> }))
vi.mock("@/utils/file-validation.js", () => ({ updateStorageUsage: vi.fn(async (uid: string, delta: number) => { usage.calls.push([uid, delta]) }) }))
vi.mock("@/lib/key-ownership.js", () => ({ keysHeldByOtherLibraryRows: h.keysHeldByOtherLibraryRows }))
vi.mock("@/lib/asset-delete.js", () => ({ deletableKeys: h.deletableKeys }))
const covers = vi.hoisted(() => ({ named: new Set<string>() }))
vi.mock("@/lib/job-cover/cover-job-refs.js", () => ({ coverKeysNamedByJobs: async (keys: string[]) => new Set(keys.filter((k) => covers.named.has(k))) }))
vi.mock("@/lib/job-output-references.js", () => ({
  blankUrlsInEveryJobOutput: h.blankUrlsInEveryJobOutput,
  urlsLinkedByJobsSince: h.urlsLinkedByJobsSince,
}))
vi.mock("@/lib/config.js", () => ({ config: h.config }))
const lookups = vi.hoisted(() => {
  class Unavailable extends Error {}
  /** As lib/deleted-job-deliverables.ts declares it: a deferral IS an unavailable lookup. */
  class Deferred extends Unavailable {}
  return { Unavailable, Deferred }
})
vi.mock("@/lib/deleted-job-deliverables.js", () => ({
  deliverablesStillInUse: h.deliverablesStillInUse,
  DeliverableLookupUnavailableError: lookups.Unavailable,
  DeliverableLookupDeferredError: lookups.Deferred,
  WAITING_ON_UNREAD_NAMES: "names-unread",
}))

import { CLOCK_SKEW_MS, MAX_DELETE_RETRIES, retryFailedStorageDeletes, startStorageDeleteRetry } from "../storage-delete-retries.js"
import {
  deleteKeyRecordingFailure,
  deleteKeysRecordingFailures,
  failedKeys,
  isUncheckedFailedAt,
  keyFailures,
  recordFailedDeletes,
  recordMomentOf,
  UNCHECKED_FAILED_AT,
} from "../storage-delete.js"

const JOB = "00000000-0000-4000-8000-0000000000aa"
const KEY = `videos/${JOB}.mp4`
const URL_ = `https://cdn.example.com/${KEY}`
const RECORDED_AT = "2026-10-02T00:00:00Z"
const row = (
  attempts: number,
  key = KEY,
  url: string | null = URL_,
  jobId: string | null = JOB,
  failedAt = RECORDED_AT,
  source = "job-output",
) => ({
  r2_key: key,
  url,
  source,
  job_id: jobId,
  attempts,
  failed_at: failedAt,
})
/**
 * The row the funnel writes for a failure: a fresh record, or a refreshed one.
 * Only the failure's own fields — never the retry's bookkeeping (attempts,
 * last attempt, error, give-up), which a re-record keeps (decided 2026-10-09).
 * A record of any source but "job-delete" has no owner to give a charge back
 * to (`give_back_to`, migration 863); a "job-delete" one leaves it as it is.
 */
const recordedRow = (key: string, url: string | null, source: string, jobId: string | null) => ({
  r2_key: key,
  url,
  source,
  job_id: jobId,
  failed_at: expect.any(String),
  ...(source === "job-delete" ? {} : { give_back_to: null }),
})
/** The retry pass's own columns: a re-record never writes them. */
const RETRY_BOOKKEEPING = ["attempts", "last_attempt_at", "last_error", "gave_up_at"] as const
/**
 * What PostgREST's upsert (ON CONFLICT (r2_key) DO UPDATE, merge-duplicates)
 * leaves in the table: a new key takes the column defaults (migration 496),
 * a recorded one gets only the columns the payload names.
 */
function applyUpsert(table: Map<string, Record<string, unknown>>, rows: Array<Record<string, unknown>>): void {
  const defaults = { attempts: 0, last_error: null, last_attempt_at: null, gave_up_at: null, created_at: "now()" }
  for (const r of rows) {
    const key = r.r2_key as string
    const existing = table.get(key)
    table.set(key, existing ? { ...existing, ...r } : { ...defaults, ...r })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h.state, {
    selectAnswers: [],
    claimAnswers: [],
    lastRead: [],
    upsertAnswer: { data: null, error: null },
    upsertAnswers: [],
    claimColumns: [],
    readFilters: [],
    updateAnswer: { data: null, error: null },
    deleteAnswer: { data: null, error: null },
    upserts: [],
    claims: [],
    updates: [],
    deletes: [],
    deleteFilters: [],
    table: undefined,
    storageConfigured: true,
  })
  h.config.STORAGE_DELETES = "on"
  h.config.DELETED_JOB_FILE_REMOVAL = "on"
  h.keysHeldByOtherLibraryRows.mockResolvedValue(new Set())
  h.deletableKeys.mockImplementation(async (keys: string[]) => keys)
  h.batchDeleteFromR2.mockImplementation(async (keys: string[]) => ({ deleted: keys.length, errors: 0, notDeleted: [] }))
  h.blankUrlsInEveryJobOutput.mockResolvedValue(1)
  h.urlsLinkedByJobsSince.mockResolvedValue(new Set())
  h.deliverablesStillInUse.mockResolvedValue(new Map())
  usage.calls = []
  // The object that failed: written well before its record.
  h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z") })
})

describe("recordFailedDeletes", () => {
  it("records each failed file — key, url, job and when the failed delete began", async () => {
    const at = new Date("2026-10-05T10:00:00.250Z")
    const out = await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-output", jobId: JOB, attemptedAt: at }])

    expect(out).toEqual({ recorded: 1, unavailable: false })
    expect(h.state.upserts).toEqual([
      {
        rows: [{ ...recordedRow(KEY, URL_, "job-output", JOB), failed_at: at.toISOString() }],
        opts: { onConflict: "r2_key" },
      },
    ])
  })

  it("a later failure at a recorded key moves the failure's moment, never ignored", async () => {
    // Independent review round: with ON CONFLICT DO NOTHING, a second failure
    // kept the first moment, so the retry took the new object for a rewrite
    // and dropped it undeleted. The new failure must still be retried.
    const at = new Date("2026-10-06T08:00:00.500Z")
    await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-output", jobId: JOB, attemptedAt: at }])
    const { rows, opts } = h.state.upserts[0]!
    expect((opts as Record<string, unknown>).ignoreDuplicates).toBeUndefined()
    expect(rows).toEqual([expect.objectContaining({ failed_at: at.toISOString() })])
  })

  it("a re-record keeps the key's attempts, last attempt, error and give-up — the payload never names them (decided 2026-10-09)", async () => {
    // A key a sweep lists again every day is re-recorded every day: resetting
    // its attempts would retry it forever. The retry pass gives up after
    // MAX_DELETE_RETRIES whoever recorded the key and however often.
    await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-scratch", jobId: null, attemptedAt: new Date() }])
    const [written] = h.state.upserts[0]!.rows as Array<Record<string, unknown>>
    for (const column of RETRY_BOOKKEEPING) expect(written).not.toHaveProperty(column)
  })

  it("re-recorded onto a row mid-retry: attempts and the claim stamp carry over, the failure's moment moves", async () => {
    const table = new Map<string, Record<string, unknown>>([
      [KEY, { r2_key: KEY, url: URL_, source: "job-scratch", job_id: null, attempts: MAX_DELETE_RETRIES - 1, last_attempt_at: "2026-10-05T00:00:00.000Z", last_error: "storage did not confirm the delete", gave_up_at: null, failed_at: RECORDED_AT, created_at: RECORDED_AT }],
    ])
    const at = new Date("2026-10-06T08:00:00.000Z")
    await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-scratch", jobId: null, attemptedAt: at }])
    applyUpsert(table, h.state.upserts[0]!.rows as Array<Record<string, unknown>>)

    expect(table.get(KEY)).toEqual(expect.objectContaining({
      attempts: MAX_DELETE_RETRIES - 1,
      last_attempt_at: "2026-10-05T00:00:00.000Z",
      last_error: "storage did not confirm the delete",
      gave_up_at: null,
      failed_at: at.toISOString(),
      // The queue position: a daily re-record never sends a key to the back.
      created_at: RECORDED_AT,
    }))
  })

  it("a given-up key stays given up when recorded again — not resurrected", async () => {
    const table = new Map<string, Record<string, unknown>>([
      [KEY, { r2_key: KEY, url: URL_, source: "job-scratch", job_id: null, attempts: MAX_DELETE_RETRIES, last_attempt_at: "2026-10-05T00:00:00.000Z", last_error: "storage did not confirm the delete", gave_up_at: "2026-10-05T00:00:00.000Z", failed_at: RECORDED_AT, created_at: RECORDED_AT }],
    ])
    await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-scratch", jobId: null, attemptedAt: new Date("2026-10-06T08:00:00.000Z") }])
    applyUpsert(table, h.state.upserts[0]!.rows as Array<Record<string, unknown>>)

    expect(table.get(KEY)).toEqual(expect.objectContaining({ attempts: MAX_DELETE_RETRIES, gave_up_at: "2026-10-05T00:00:00.000Z" }))
  })

  it("a first failure starts from the table's defaults: no attempts, never tried, not given up", async () => {
    const table = new Map<string, Record<string, unknown>>()
    await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-output", jobId: JOB, attemptedAt: new Date() }])
    applyUpsert(table, h.state.upserts[0]!.rows as Array<Record<string, unknown>>)
    expect(table.get(KEY)).toEqual(expect.objectContaining({ attempts: 0, last_attempt_at: null, last_error: null, gave_up_at: null }))

    // The defaults applyUpsert assumes are the migration's.
    const sql = readFileSync(new URL("../../../../supabase/migrations/496_storage_delete_retries.sql", import.meta.url), "utf8")
    expect(sql).toMatch(/\n\s*attempts\s+integer NOT NULL DEFAULT 0\b/)
    for (const column of ["last_error", "last_attempt_at", "gave_up_at"]) {
      expect(sql).toMatch(new RegExp(`\\n\\s*${column}\\s+(text|timestamptz),?\\n`))
    }
  })

  it("writes nothing for no failures", async () => {
    expect(await recordFailedDeletes([])).toEqual({ recorded: 0, unavailable: false })
    expect(h.from).not.toHaveBeenCalled()
  })

  it.each([
    ["42P01", "table"],
    ["PGRST205", "table (schema cache)"],
    ["42703", "column"],
    ["PGRST204", "column (schema cache)"],
  ])("tolerates a database without the record yet (%s, missing %s)", async (code) => {
    h.state.upsertAnswer = { data: null, error: { code, message: "missing" } }
    expect(await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-output", jobId: JOB, attemptedAt: new Date() }])).toEqual({ recorded: 0, unavailable: true })
  })

  it("throws on any other failure, so the reaper leaves the batch unmarked", async () => {
    h.state.upsertAnswer = { data: null, error: { code: "57014", message: "timeout" } }
    await expect(recordFailedDeletes([{ key: KEY, url: URL_, source: "job-output", jobId: JOB, attemptedAt: new Date() }])).rejects.toThrow(/timeout/)
  })

  describe("whose storage gets the file's charge back (give_back_to, migration 863)", () => {
    const OWNER = "aaaaaaaa-2222-4333-8444-555555555555"
    const MOVED_AT = new Date("2026-10-06T08:00:00.000Z")
    const deferred = () => new Map<string, Record<string, unknown>>([
      [KEY, { r2_key: KEY, url: URL_, source: "job-delete", job_id: JOB, attempts: 0, last_attempt_at: RECORDED_AT, last_error: null, gave_up_at: null, failed_at: RECORDED_AT, created_at: RECORDED_AT, give_back_to: OWNER }],
    ])

    it("another source's record of a deleted job's key clears its owner: a stale owner never outlives the source that wrote it", async () => {
      const table = deferred()
      await recordFailedDeletes([{ key: KEY, url: URL_, source: "retention", jobId: JOB, attemptedAt: MOVED_AT }])
      applyUpsert(table, h.state.upserts[0]!.rows as Array<Record<string, unknown>>)
      expect(table.get(KEY)).toEqual(expect.objectContaining({ source: "retention", give_back_to: null }))
    })

    it("a job-delete re-record leaves the owner its deferral wrote", async () => {
      const table = deferred()
      await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-delete", jobId: JOB, attemptedAt: MOVED_AT }])
      const [written] = h.state.upserts[0]!.rows as Array<Record<string, unknown>>
      expect(written).not.toHaveProperty("give_back_to")
      applyUpsert(table, h.state.upserts[0]!.rows as Array<Record<string, unknown>>)
      expect(table.get(KEY)).toEqual(expect.objectContaining({ source: "job-delete", give_back_to: OWNER, failed_at: MOVED_AT.toISOString() }))
    })

    it("a failure recorded over a record written before its check replaces the mark with the failure's own moment", async () => {
      // lib/deleted-job-file-deferral.ts writes the record before the check, with
      // no failure moment; the delete that fails after the check records its own.
      const table = new Map<string, Record<string, unknown>>([
        [KEY, { ...deferred().get(KEY)!, failed_at: UNCHECKED_FAILED_AT, created_at: RECORDED_AT }],
      ])
      expect(recordMomentOf(table.get(KEY) as { failed_at: string; created_at: string })).toBe(RECORDED_AT)
      await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-delete", jobId: JOB, attemptedAt: MOVED_AT }])
      applyUpsert(table, h.state.upserts[0]!.rows as Array<Record<string, unknown>>)
      const after = table.get(KEY) as { failed_at: string; created_at: string; give_back_to: string; last_attempt_at: string }
      // Checked now: its moment is the failure's, everywhere it is read.
      expect(isUncheckedFailedAt(after.failed_at)).toBe(false)
      expect(after).toMatchObject({ failed_at: MOVED_AT.toISOString(), created_at: RECORDED_AT, give_back_to: OWNER, last_attempt_at: RECORDED_AT })
      expect(recordMomentOf(after)).toBe(MOVED_AT.toISOString())
    })

    it("both kinds at once, the second write refused as not on this database: the first write's records are counted", async () => {
      const other = `images/${JOB}-v1.png`
      h.state.upsertAnswers = [{ data: null, error: null }, { data: null, error: { code: "42P01", message: "missing" } }]
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      try {
        expect(await recordFailedDeletes([
          { key: KEY, url: URL_, source: "job-delete", jobId: JOB, attemptedAt: MOVED_AT },
          { key: other, url: null, source: "media", jobId: null, attemptedAt: MOVED_AT },
        ])).toEqual({ recorded: 1, unavailable: true })
      } finally {
        warn.mockRestore()
      }
    })

    it("both kinds at once go in two writes, so the job-delete row's owner is never written over", async () => {
      const other = `images/${JOB}-v1.png`
      await recordFailedDeletes([
        { key: KEY, url: URL_, source: "job-delete", jobId: JOB, attemptedAt: MOVED_AT },
        { key: other, url: null, source: "media", jobId: null, attemptedAt: MOVED_AT },
      ])
      expect(h.state.upserts.map((u) => (u.rows as Array<Record<string, unknown>>).map((r) => [r.r2_key, "give_back_to" in r]))).toEqual([
        [[other, true]],
        [[KEY, false]],
      ])
    })

    it.each([
      ["PGRST204", "Could not find the 'give_back_to' column of 'storage_delete_retries' in the schema cache"],
      ["42703", 'column "give_back_to" of relation "storage_delete_retries" does not exist'],
      ["42703", "missing"],
    ])("a database without the column (%s, %s): written again without it, and recorded", async (code, message) => {
      h.state.upsertAnswers = [{ data: null, error: { code, message } }]
      expect(await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-output", jobId: JOB, attemptedAt: MOVED_AT }])).toEqual({ recorded: 1, unavailable: false })
      expect(h.state.upserts.map((u) => "give_back_to" in (u.rows as Array<Record<string, unknown>>)[0]!)).toEqual([true, false])
    })
  })
})

describe("retryFailedStorageDeletes", () => {
  it("stands down on a deployment that deletes nothing (STORAGE_DELETES=skip): it reads, claims, deletes and counts nothing, so every record stays as it is", async () => {
    // Its bookkeeping would read a skipped delete as a failed one — an attempt
    // counted on every record, then given up — and the records a database copy
    // came with belong to the deployment that wrote them.
    const warnLog = vi.spyOn(console, "warn").mockImplementation(() => {})
    h.config.STORAGE_DELETES = "skip"
    h.state.selectAnswers = [{ data: [row(MAX_DELETE_RETRIES - 1)], error: null }]

    const result = await retryFailedStorageDeletes()

    expect(result).toEqual({ retried: 0, deleted: 0, failed: 0, gaveUp: 0, released: 0, errors: 0 })
    expect(h.from).not.toHaveBeenCalled()
    expect(h.state.claims).toEqual([])
    expect(h.state.updates).toEqual([])
    expect(h.state.deletes).toEqual([])
    expect(h.headR2Object).not.toHaveBeenCalled()
    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(h.blankUrlsInEveryJobOutput).not.toHaveBeenCalled()
    expect(warnLog).toHaveBeenCalledWith(expect.stringContaining("STORAGE_DELETES=skip"))
    warnLog.mockRestore()
  })

  describe("with the removal of a deleted job's result files switched off (DELETED_JOB_FILE_REMOVAL, off unless set)", () => {
    // Two deployments can share this list. One that has the removal off must
    // leave every "job-delete" record exactly as it is: a record another
    // deployment wrote ahead of its check names a file nothing has checked,
    // and a claim's stamp would hide it from that deployment's pass for a day.
    const OTHER = "images/00000000-0000-4000-8000-0000000000bb.png"
    const OTHER_URL = `https://cdn.example.com/${OTHER}`
    const OWNER = "00000000-0000-4000-8000-0000000000cc"
    const jobDelete = { ...row(2, KEY, URL_, JOB, RECORDED_AT, "job-delete"), last_attempt_at: "2026-10-03T00:00:00Z", give_back_to: OWNER }
    const other = { ...row(0, OTHER, OTHER_URL, null, RECORDED_AT, "retention"), last_attempt_at: null }

    it.each([["off"], [undefined]])("%s: a job-delete record is neither read nor claimed, and keeps its attempts and last attempt; another source's record in the same batch is retried", async (mode) => {
      ;(h.config as Record<string, unknown>).DELETED_JOB_FILE_REMOVAL = mode
      const table = new Map<string, Record<string, unknown>>([[KEY, { ...jobDelete }], [OTHER, { ...other }]])
      h.state.table = table
      h.state.selectAnswers = [{ data: [jobDelete, other], error: null }]

      const result = await retryFailedStorageDeletes()

      expect(h.state.readFilters).toEqual([["neq", "source", "job-delete"]])
      expect(h.state.claims).toHaveLength(1)
      expect(h.state.claims[0]!.keys).toEqual([OTHER])
      expect(h.state.claims[0]!.filters).toContainEqual(["neq", "source", "job-delete"])
      // The deleted job's file: not checked, not sized, not deleted, not given back, its record untouched.
      expect(h.deliverablesStillInUse).not.toHaveBeenCalled()
      expect(h.headR2Object).toHaveBeenCalledTimes(1)
      expect(h.headR2Object).toHaveBeenCalledWith(OTHER)
      expect(h.batchDeleteFromR2).toHaveBeenCalledWith([OTHER])
      expect(usage.calls).toEqual([])
      expect(table.get(KEY)).toEqual(jobDelete)
      expect(h.state.deletes).toEqual([OTHER])
      expect(h.state.updates).toEqual([])
      expect(result).toEqual({ retried: 1, deleted: 1, failed: 0, gaveUp: 0, released: 0, errors: 0 })
    })

    it("a key that became a deleted job's between the read and the claim is not claimed either", async () => {
      h.config.DELETED_JOB_FILE_REMOVAL = "off"
      // Read as another source's; a delete for good on another deployment has recorded it since.
      const table = new Map<string, Record<string, unknown>>([[KEY, { ...jobDelete }]])
      h.state.table = table
      h.state.selectAnswers = [{ data: [{ ...jobDelete, source: "retention" }], error: null }]
      h.state.claimAnswers = [{ data: [], error: null }]

      const result = await retryFailedStorageDeletes()

      expect(table.get(KEY)).toEqual(jobDelete)
      expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
      expect(result).toEqual({ retried: 0, deleted: 0, failed: 0, gaveUp: 0, released: 0, errors: 0 })
    })

    it("on: a job-delete record is read and claimed like any other (no source is left out)", async () => {
      h.state.selectAnswers = [{ data: [jobDelete], error: null }]

      await retryFailedStorageDeletes()

      expect(h.state.readFilters).toEqual([])
      expect(h.state.claims[0]!.keys).toEqual([KEY])
      expect(h.state.claims[0]!.filters).not.toContainEqual(["neq", "source", "job-delete"])
      expect(h.deliverablesStillInUse).toHaveBeenCalledTimes(1)
    })
  })

  it("a retried delete that succeeds blanks the file's links everywhere, then drops the record", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]

    const result = await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).toHaveBeenCalledWith([KEY])
    expect(h.blankUrlsInEveryJobOutput).toHaveBeenCalledWith([URL_])
    expect(h.state.deletes).toEqual([KEY])
    expect(h.state.updates).toEqual([])
    expect(result).toMatchObject({ retried: 1, deleted: 1, failed: 0, gaveUp: 0, errors: 0 })
  })

  it("a retry that fails again counts the attempt and keeps the record and the link", async () => {
    h.state.selectAnswers = [{ data: [row(1)], error: null }]
    h.batchDeleteFromR2.mockResolvedValue({ deleted: 0, errors: 1, notDeleted: [KEY] })

    const result = await retryFailedStorageDeletes()

    expect(h.state.updates).toHaveLength(1)
    expect(h.state.updates[0]!.key).toBe(KEY)
    expect(h.state.updates[0]!.values).toMatchObject({ attempts: 2 })
    expect(h.state.updates[0]!.values.gave_up_at).toBeUndefined()
    expect(h.blankUrlsInEveryJobOutput).not.toHaveBeenCalled()
    expect(h.state.deletes).toEqual([])
    expect(result).toMatchObject({ retried: 1, deleted: 0, failed: 1, gaveUp: 0 })
  })

  it(`gives up after ${MAX_DELETE_RETRIES} attempts: logs, stamps the record, and never blanks the link`, async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.selectAnswers = [{ data: [row(MAX_DELETE_RETRIES - 1)], error: null }]
    h.batchDeleteFromR2.mockResolvedValue({ deleted: 0, errors: 1, notDeleted: [KEY] })

    const result = await retryFailedStorageDeletes()

    expect(h.state.updates[0]!.values).toMatchObject({ attempts: MAX_DELETE_RETRIES })
    expect(typeof h.state.updates[0]!.values.gave_up_at).toBe("string")
    expect(h.blankUrlsInEveryJobOutput).not.toHaveBeenCalled()
    expect(result.gaveUp).toBe(1)
    expect(errorLog.mock.calls.some((c) => String(c[0]).includes(KEY) || String(c.join(" ")).includes(KEY))).toBe(true)
    errorLog.mockRestore()
  })

  it("only asks for records not given up and not tried within the last day", async () => {
    h.state.selectAnswers = [{ data: [], error: null }]
    await retryFailedStorageDeletes()
    const read = h.from.mock.results[0]!.value.select.mock.results[0]!.value
    expect(read.is).toHaveBeenCalledWith("gave_up_at", null)
    expect(read.or.mock.calls[0]![0]).toMatch(/^last_attempt_at\.is\.null,last_attempt_at\.lt\./)
  })

  // Independent review round: passes on several replicas (every boot runs
  // one) never work the same record.
  it("claims its batch before touching storage: the same filter, re-checked as it stamps last_attempt_at", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    await retryFailedStorageDeletes()

    expect(h.state.claims).toHaveLength(1)
    const claim = h.state.claims[0]!
    expect(claim.keys).toEqual([KEY])
    expect(typeof claim.values.last_attempt_at).toBe("string")
    expect(claim.filters).toContainEqual(["is", "gave_up_at", null])
    expect(claim.filters.find((f) => f[0] === "or")![1]).toMatch(/^last_attempt_at\.is\.null,last_attempt_at\.lt\./)
    // Claimed before the storage lookup.
    expect(h.from.mock.invocationCallOrder[1]!).toBeLessThan(h.headR2Object.mock.invocationCallOrder[0]!)
  })

  it("works only the records its claim won: one another pass took is left alone", async () => {
    const OTHER_KEY = `videos/${JOB}-raw.mov`
    h.state.selectAnswers = [{ data: [row(0), row(0, OTHER_KEY, `https://cdn.example.com/${OTHER_KEY}`)], error: null }]
    // Another replica claimed KEY between the read and this claim.
    h.state.claimAnswers = [{ data: [row(0, OTHER_KEY, `https://cdn.example.com/${OTHER_KEY}`)], error: null }]

    await retryFailedStorageDeletes()

    expect(h.headR2Object).toHaveBeenCalledTimes(1)
    expect(h.batchDeleteFromR2).toHaveBeenCalledWith([OTHER_KEY])
    expect(h.state.deletes).toEqual([OTHER_KEY])
  })

  it("a failed claim deletes nothing", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    h.state.claimAnswers = [{ data: null, error: { code: "57014", message: "timeout" } }]
    const result = await retryFailedStorageDeletes()
    expect(h.headR2Object).not.toHaveBeenCalled()
    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(result.errors).toBeGreaterThan(0)
  })

  it("drops and counts only the failure it worked: a newer failure recorded at the key meanwhile is kept", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    await retryFailedStorageDeletes()
    expect(h.state.deleteFilters).toEqual([{ key: KEY, failedAt: RECORDED_AT }])

    vi.clearAllMocks()
    h.state.updates = []
    h.state.selectAnswers = [{ data: [row(1)], error: null }]
    h.batchDeleteFromR2.mockResolvedValue({ deleted: 0, errors: 1, notDeleted: [KEY] })
    h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z") })
    await retryFailedStorageDeletes()
    // The attempt is counted against this pass's own claim stamp.
    const stamp = h.state.claims[h.state.claims.length - 1]!.values.last_attempt_at
    expect(typeof stamp).toBe("string")
    expect(h.state.updates).toEqual([expect.objectContaining({ key: KEY, matchCol: "last_attempt_at", matchValue: stamp })])
  })

  // Round 5 (decided 2026-10-09): the attempt is counted by key and the pass's
  // own claim stamp. A re-record never writes the stamp, so one that lands
  // between the claim and the count no longer leaves the attempt uncounted.
  describe("a re-record between the claim and the count", () => {
    const NEWER = (n: number) => `2026-10-0${3 + n}T00:00:00.000Z`
    const seedTable = (attempts: number) => {
      h.state.table = new Map([[KEY, { ...row(attempts), last_attempt_at: null, gave_up_at: null, last_error: null }]])
    }
    /** Storage again does not confirm the delete — and meanwhile the funnel records a newer failure at the key. */
    const failWhileReRecorded = (n: number) => {
      h.batchDeleteFromR2.mockImplementation(async () => {
        await recordFailedDeletes([{ key: KEY, url: URL_, source: "job-output", jobId: JOB, attemptedAt: new Date(NEWER(n)) }])
        applyUpsert(h.state.table!, h.state.upserts[h.state.upserts.length - 1]!.rows as Array<Record<string, unknown>>)
        return { deleted: 0, errors: 1, notDeleted: [KEY] }
      })
    }

    it("still counts the attempt, and keeps the newer failure for the next pass", async () => {
      seedTable(1)
      failWhileReRecorded(0)
      h.state.selectAnswers = [{ data: [h.state.table!.get(KEY)], error: null }]

      const result = await retryFailedStorageDeletes()

      const after = h.state.table!.get(KEY)!
      expect(after.attempts).toBe(2)
      expect(after.failed_at).toBe(NEWER(0))
      expect(after.gave_up_at).toBeNull()
      expect(result).toMatchObject({ failed: 1, gaveUp: 0 })
      expect(h.state.deletes).toEqual([])
    })

    it(`reaches the cap after ${MAX_DELETE_RETRIES}, however often a re-record lands in that window`, async () => {
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
      seedTable(0)
      for (let pass = 0; pass < MAX_DELETE_RETRIES; pass++) {
        expect(h.state.table!.get(KEY)!.gave_up_at).toBeNull()
        failWhileReRecorded(pass)
        h.state.selectAnswers = [{ data: [{ ...h.state.table!.get(KEY)! }], error: null }]
        await retryFailedStorageDeletes()
        expect(h.state.table!.get(KEY)!.attempts).toBe(pass + 1)
      }
      const after = h.state.table!.get(KEY)!
      expect(after.attempts).toBe(MAX_DELETE_RETRIES)
      expect(typeof after.gave_up_at).toBe("string")
      expect(errorLog.mock.calls.some((c) => c.join(" ").includes(`Giving up on deleting ${KEY}`))).toBe(true)
      errorLog.mockRestore()
    })
  })

  it("an object rewritten in the same second the failed delete began is kept (LastModified has whole seconds)", async () => {
    // Independent review round: storage dates an object to the second, so one
    // written at 12:00:00.300 reads 12:00:00 — earlier than a delete that
    // began at 12:00:00.700, though it came after it.
    h.state.selectAnswers = [{ data: [row(0, KEY, URL_, JOB, "2026-10-02T12:00:00.700Z")], error: null }]
    h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-02T12:00:00Z") })

    const result = await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(h.blankUrlsInEveryJobOutput).not.toHaveBeenCalled()
    expect(result.released).toBe(1)
  })

  it("an object last written two seconds or more before the failed delete began is the one that failed, and is deleted", async () => {
    h.state.selectAnswers = [{ data: [row(0, KEY, URL_, JOB, "2026-10-02T12:00:02.000Z")], error: null }]
    h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-02T12:00:00Z") })
    await retryFailedStorageDeletes()
    expect(h.batchDeleteFromR2).toHaveBeenCalledWith([KEY])
  })

  it("re-runs the library and relay guards: a file another row now holds is never deleted, and its record is released", async () => {
    const OTHER_KEY = `videos/${JOB}-raw.mov`
    h.state.selectAnswers = [{ data: [row(0), row(0, OTHER_KEY, `https://cdn.example.com/${OTHER_KEY}`)], error: null }]
    h.keysHeldByOtherLibraryRows.mockResolvedValue(new Set([KEY]))

    const result = await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).toHaveBeenCalledWith([OTHER_KEY])
    expect(h.blankUrlsInEveryJobOutput).toHaveBeenCalledWith([`https://cdn.example.com/${OTHER_KEY}`])
    expect(h.state.deletes.flat().sort()).toEqual([KEY, OTHER_KEY].sort())
    expect(result.released).toBe(1)
  })

  it("a job's cover copy a job shows again is kept, and its record released", async () => {
    const COVER = `job-covers/00000000-0000-4000-8000-000000000001/cover-${"a".repeat(32)}-${"b".repeat(32)}.png`
    covers.named = new Set([COVER])
    try {
      h.state.selectAnswers = [{ data: [row(0, COVER, `https://cdn.example.com/${COVER}`, null)], error: null }]
      const result = await retryFailedStorageDeletes()
      expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
      expect(result.released).toBe(1)
    } finally {
      covers.named = new Set()
    }
  })

  it("any library row naming the key holds it — the retry counts none as the file's own", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    await retryFailedStorageDeletes()
    const isOwnJob = h.keysHeldByOtherLibraryRows.mock.calls[0]![1] as (key: string, jobId: string) => boolean
    // Even a row tied to the very job whose output named the file.
    expect(isOwnJob(KEY, JOB)).toBe(false)
  })

  it("retries an asset's and a location's failed delete the same way", async () => {
    const ASSET = "images/asset-1.png"
    const LOC = "locations/main.png"
    h.state.selectAnswers = [{
      data: [row(0, ASSET, `https://cdn.example.com/${ASSET}`, null), row(0, LOC, `https://cdn.example.com/${LOC}`, null)],
      error: null,
    }]

    const result = await retryFailedStorageDeletes()

    expect(h.keysHeldByOtherLibraryRows).toHaveBeenCalledWith([ASSET, LOC], expect.any(Function))
    expect(h.deletableKeys).toHaveBeenCalledWith([ASSET, LOC])
    expect(h.batchDeleteFromR2).toHaveBeenCalledWith([ASSET, LOC])
    expect(h.state.deletes).toEqual([ASSET, LOC])
    expect(result).toMatchObject({ retried: 2, deleted: 2 })
  })

  it("a record with no url is deleted and dropped, with nothing to blank", async () => {
    h.state.selectAnswers = [{ data: [row(0, KEY, null, null)], error: null }]

    await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).toHaveBeenCalledWith([KEY])
    expect(h.blankUrlsInEveryJobOutput).not.toHaveBeenCalled()
    expect(h.state.deletes).toEqual([KEY])
  })

  it("a NEW object written at the key after the failure was recorded is never deleted; the record is dropped", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-03T00:00:00Z") })

    const result = await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(h.blankUrlsInEveryJobOutput).not.toHaveBeenCalled()
    expect(h.state.deletes).toEqual([KEY])
    expect(result.released).toBe(1)
  })

  it("an object with no date to prove it is the old one is kept too", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    h.headR2Object.mockResolvedValue({ exists: true })
    await retryFailedStorageDeletes()
    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
  })

  it("an object storage no longer has is already gone: links blanked, record dropped, no delete sent", async () => {
    h.state.selectAnswers = [{ data: [row(2)], error: null }]
    h.headR2Object.mockResolvedValue({ exists: false })

    const result = await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(h.blankUrlsInEveryJobOutput).toHaveBeenCalledWith([URL_])
    expect(h.state.deletes).toEqual([KEY])
    expect(result.deleted).toBe(1)
  })

  it("deletes nothing when storage cannot say whether the object is still the old one", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    h.headR2Object.mockRejectedValue(new Error("503"))
    const result = await retryFailedStorageDeletes()
    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(h.state.deletes).toEqual([])
    expect(result.errors).toBeGreaterThan(0)
  })

  describe("a deleted job's file asks the deleted-job check again, whole (decided 2026-11-23)", () => {
    // lib/deleted-job-files.ts records "job-delete" with each file's job. The
    // retry asks lib/deleted-job-deliverables.ts again before it retries: every
    // place that can name the file, unfinished jobs and runs, the Library, the
    // hold, the relay rule and video-editor projects (any, the owner unknown).
    const DELIVERABLE = `thumbnails/${JOB}.png`
    const recordOf = (jobId: string | null = JOB, key = DELIVERABLE) => row(0, key, `https://cdn.example.com/${key}`, jobId, RECORDED_AT, "job-delete")

    it("asks it with the key, the record's job and no owner, and retries the delete when nothing uses the file", async () => {
      h.state.selectAnswers = [{ data: [recordOf()], error: null }]
      h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z") })

      const result = await retryFailedStorageDeletes()

      expect(h.deliverablesStillInUse).toHaveBeenCalledWith([{ key: DELIVERABLE, jobId: JOB }])
      expect(h.batchDeleteFromR2).toHaveBeenCalledWith([DELIVERABLE])
      expect(result).toMatchObject({ retried: 1, deleted: 1, released: 0 })
    })

    it("keeps the file and drops the record when something still uses it: no lookup in storage, no delete", async () => {
      h.state.selectAnswers = [{ data: [recordOf()], error: null }]
      h.deliverablesStillInUse.mockResolvedValue(new Map([[DELIVERABLE, "named-elsewhere"]]))

      const result = await retryFailedStorageDeletes()

      expect(h.headR2Object).not.toHaveBeenCalled()
      expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
      expect(h.state.deleteFilters).toEqual([{ key: DELIVERABLE, failedAt: RECORDED_AT }])
      expect(result).toMatchObject({ retried: 0, released: 1, errors: 0 })
    })

    it("reads the job from the key when the record has none, and keeps a key whose job cannot be told", async () => {
      h.state.selectAnswers = [{ data: [recordOf(null), recordOf(null, "images/no-job-here.png")], error: null }]
      h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z") })

      const result = await retryFailedStorageDeletes()

      expect(h.deliverablesStillInUse).toHaveBeenCalledWith([{ key: DELIVERABLE, jobId: JOB }])
      expect(h.batchDeleteFromR2).toHaveBeenCalledWith([DELIVERABLE])
      expect(result.released).toBe(1)
    })

    it("deletes nothing and drops no record when the check fails", async () => {
      h.state.selectAnswers = [{ data: [recordOf()], error: null }]
      h.deliverablesStillInUse.mockRejectedValue(new Error("lookup down"))
      const err = vi.spyOn(console, "error").mockImplementation(() => {})
      try {
        const result = await retryFailedStorageDeletes()

        expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
        expect(h.state.deletes).toEqual([])
        expect(result.errors).toBeGreaterThan(0)
      } finally {
        err.mockRestore()
      }
    })

    it.each([
      ["its lookup is not on this database yet", () => new lookups.Unavailable("file_names_kept is not on this database yet"), 0],
      // retry_pass_waits_on_deferred: the file names of many rows are still being read.
      ["it waits for the file names still being read", () => new lookups.Deferred("the file names of 501 rows are not read yet"), 0],
      ["it fails", () => new Error("lookup down"), 1],
    ] as const)("when the check cannot run (%s), those records wait as they are and the other records go on", async (_label, error, errorCount) => {
      const other = row(0, `images/${JOB}-other.png`, null, JOB, RECORDED_AT, "retention")
      h.state.selectAnswers = [{ data: [recordOf(), other], error: null }]
      h.deliverablesStillInUse.mockRejectedValue(error())
      h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z") })
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const err = vi.spyOn(console, "error").mockImplementation(() => {})
      try {
        const result = await retryFailedStorageDeletes()
        // The other record is retried; the deleted job's file is neither deleted nor its record dropped.
        expect(h.batchDeleteFromR2).toHaveBeenCalledWith([`images/${JOB}-other.png`])
        expect(h.state.deleteFilters).toEqual([{ key: `images/${JOB}-other.png`, failedAt: RECORDED_AT }])
        expect(result.errors).toBe(errorCount)
      } finally {
        warn.mockRestore()
        err.mockRestore()
      }
    })

    describe("a file the check cannot clear while rows' file names are not read yet (names-unread)", () => {
      it("waits: not deleted, its record kept, one check counted, and the count logged; never kept for good", async () => {
        h.state.selectAnswers = [{ data: [recordOf()], error: null }]
        h.deliverablesStillInUse.mockResolvedValue(new Map([[DELIVERABLE, "names-unread"]]))
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
        try {
          const result = await retryFailedStorageDeletes()

          expect(h.headR2Object).not.toHaveBeenCalled()
          expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
          // Neither dropped (kept for good) nor deleted: its record stays, one check counted on this pass's claim.
          expect(h.state.deletes).toEqual([])
          expect(h.state.updates).toHaveLength(1)
          expect(h.state.updates[0]!).toMatchObject({ key: DELIVERABLE, matchCol: "last_attempt_at" })
          expect(h.state.updates[0]!.values).toMatchObject({ attempts: 1, last_error: expect.stringMatching(/not read/) })
          expect(h.state.updates[0]!.values.gave_up_at).toBeUndefined()
          expect(result).toMatchObject({ retried: 0, released: 0, gaveUp: 0, errors: 0 })
          // Counts only: how many wait, never which.
          const lines = warn.mock.calls.map((c) => String(c[0])).filter((m) => /not read yet/.test(m))
          expect(lines).toHaveLength(1)
          expect(lines[0]).toMatch(/\b1 deleted job/)
          expect(lines[0]).not.toContain(DELIVERABLE)
        } finally {
          warn.mockRestore()
        }
      })

      it("a file still waiting at the cap of checks is given up (it stays in storage), so a row never read cannot grow the work without end", async () => {
        h.state.selectAnswers = [{ data: [{ ...recordOf(), attempts: MAX_DELETE_RETRIES - 1 }], error: null }]
        h.deliverablesStillInUse.mockResolvedValue(new Map([[DELIVERABLE, "names-unread"]]))
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
        try {
          const result = await retryFailedStorageDeletes()

          expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
          expect(h.state.deletes).toEqual([])
          expect(h.state.updates[0]!.values).toMatchObject({ attempts: MAX_DELETE_RETRIES, gave_up_at: expect.any(String) })
          expect(result).toMatchObject({ gaveUp: 1 })
          expect(warn.mock.calls.some((c) => /given up/.test(String(c[0])))).toBe(true)
        } finally {
          warn.mockRestore()
        }
      })

      it("only the files the check answers so wait: one named elsewhere is released, one unused is deleted", async () => {
        const named = `thumbnails/${JOB}-named.png`
        const unused = `thumbnails/${JOB}-unused.png`
        h.state.selectAnswers = [{ data: [recordOf(), recordOf(JOB, named), recordOf(JOB, unused)], error: null }]
        h.deliverablesStillInUse.mockResolvedValue(new Map([[DELIVERABLE, "names-unread"], [named, "named-elsewhere"]]))
        h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z") })
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
        try {
          const result = await retryFailedStorageDeletes()

          expect(h.batchDeleteFromR2).toHaveBeenCalledWith([unused])
          expect(h.state.deleteFilters.map((d) => d.key).sort()).toEqual([named, unused].sort())
          expect(h.state.updates.map((u) => u.key)).toEqual([DELIVERABLE])
          expect(result).toMatchObject({ released: 1, deleted: 1 })
        } finally {
          warn.mockRestore()
        }
      })
    })

    describe("a file its delete left on the list, with whose storage gets its charge back", () => {
      const OWNER = "aaaaaaaa-2222-4333-8444-555555555555"
      const withOwner = (giveBackTo: string | null, key = DELIVERABLE) => ({ ...recordOf(JOB, key), give_back_to: giveBackTo })

      it("a removal stopped after the delete committed is finished here: the file is deleted and its charge given back, once", async () => {
        h.state.selectAnswers = [{ data: [withOwner(OWNER)], error: null }]
        h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z"), sizeBytes: 300 })

        const result = await retryFailedStorageDeletes()

        expect(h.batchDeleteFromR2).toHaveBeenCalledWith([DELIVERABLE])
        expect(result).toMatchObject({ deleted: 1 })
        expect(usage.calls).toEqual([[OWNER, -300]])
      })

      it("a file already gone (the removal deleted it, and gave its charge back) gives nothing back", async () => {
        h.state.selectAnswers = [{ data: [withOwner(OWNER)], error: null }]
        h.headR2Object.mockResolvedValue({ exists: false })

        await retryFailedStorageDeletes()

        expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
        expect(usage.calls).toEqual([])
      })

      it("a record another source wrote gives nothing back, whatever owner it carries", async () => {
        h.state.selectAnswers = [{ data: [{ ...row(0, DELIVERABLE, `https://cdn.example.com/${DELIVERABLE}`, JOB, RECORDED_AT, "retention"), give_back_to: OWNER }], error: null }]
        h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z"), sizeBytes: 300 })

        const result = await retryFailedStorageDeletes()

        expect(h.batchDeleteFromR2).toHaveBeenCalledWith([DELIVERABLE])
        expect(result).toMatchObject({ deleted: 1 })
        expect(usage.calls).toEqual([])
      })

      it("a database without the column: the claim is made again without it, the pass goes on, and nothing is given back", async () => {
        // A full first batch, so the pass reads a second one.
        const full = Array.from({ length: 100 }, (_, i) => recordOf(JOB, `images/${JOB}-p${i}.png`))
        h.state.selectAnswers = [{ data: full, error: null }, { data: [recordOf()], error: null }]
        h.state.claimAnswers = [{ data: null, error: { code: "PGRST204", message: "Could not find the 'give_back_to' column of 'storage_delete_retries' in the schema cache" } }]
        h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z"), sizeBytes: 300 })

        const result = await retryFailedStorageDeletes()

        // The first claim asked for the column; the same claim again, and the next batch's, did not.
        expect(h.state.claimColumns).toEqual([
          expect.stringContaining("give_back_to"),
          expect.not.stringContaining("give_back_to"),
          expect.not.stringContaining("give_back_to"),
        ])
        expect(result).toMatchObject({ deleted: 101, errors: 0 })
        expect(usage.calls).toEqual([])

        // The next pass asks for the column again (it may have arrived since).
        h.state.claimColumns = []
        h.state.selectAnswers = [{ data: [recordOf()], error: null }]
        await retryFailedStorageDeletes()
        expect(h.state.claimColumns).toEqual([expect.stringContaining("give_back_to")])
      })

      it.each([
        ["42703", "missing"],
        ["PGRST204", "Could not find a column in the schema cache"],
      ])("a claim refused for any missing column (%s, %s) is made again without the owner column, and the pass goes on", async (code, message) => {
        h.state.selectAnswers = [{ data: [withOwner(OWNER)], error: null }]
        h.state.claimAnswers = [{ data: null, error: { code, message } }]
        h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z"), sizeBytes: 300 })

        const result = await retryFailedStorageDeletes()

        expect(h.state.claimColumns).toEqual([expect.stringContaining("give_back_to"), expect.not.stringContaining("give_back_to")])
        expect(h.batchDeleteFromR2).toHaveBeenCalledWith([DELIVERABLE])
        expect(result).toMatchObject({ deleted: 1, errors: 0 })
      })

      it.each([
        ["42703", "missing"],
        ["PGRST204", "Could not find a column in the schema cache"],
      ])("a claim still refused without the owner column (%s, %s) makes the pass a no-op: nothing deleted, nothing dropped, no error counted", async (code, message) => {
        h.state.selectAnswers = [{ data: [withOwner(OWNER)], error: null }]
        h.state.claimAnswers = [{ data: null, error: { code, message } }, { data: null, error: { code, message } }]

        const result = await retryFailedStorageDeletes()

        expect(h.state.claimColumns).toHaveLength(2)
        expect(h.headR2Object).not.toHaveBeenCalled()
        expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
        expect(h.state.deletes).toEqual([])
        expect(result).toEqual({ retried: 0, deleted: 0, failed: 0, gaveUp: 0, released: 0, errors: 0 })
      })

      it("nothing is given back for a record with no owner, an uncounted file, or a delete storage did not confirm", async () => {
        const other = `images/${JOB}-v1.png`
        const third = `images/${JOB}-v2.png`
        h.state.selectAnswers = [{ data: [withOwner(null), withOwner(OWNER, other), withOwner(OWNER, third)], error: null }]
        h.headR2Object.mockImplementation(async (key: string) => ({
          exists: true,
          lastModified: new Date("2026-10-01T00:00:00Z"),
          sizeBytes: 300,
          ...(key === other ? { metadata: { "nodaro-uncounted": other } } : {}),
        }))
        h.batchDeleteFromR2.mockImplementation(async (keys: string[]) => ({ deleted: keys.length - 1, errors: 1, notDeleted: [third] }))

        await retryFailedStorageDeletes()

        expect(usage.calls).toEqual([])
      })
    })

    describe("a record its delete wrote before the check carries no failure moment (UNCHECKED_FAILED_AT)", () => {
      // lib/deleted-job-file-deferral.ts: `failed_at` is the earliest moment
      // there is, and the record's own moment is `created_at`.
      /** As the database spells the mark back. */
      const MARK_FROM_DB = "1970-01-01T00:00:00+00:00"
      const WRITTEN_AT = "2026-10-02T00:00:00.000Z"
      const unchecked = (failedAt = MARK_FROM_DB, createdAt: string | null = WRITTEN_AT) => ({
        ...recordOf(),
        failed_at: failedAt,
        ...(createdAt ? { created_at: createdAt } : {}),
      })

      it("the claim asks for when the record was written", async () => {
        h.state.selectAnswers = [{ data: [unchecked()], error: null }]
        h.headR2Object.mockResolvedValue({ exists: false })
        await retryFailedStorageDeletes()
        expect(h.state.claimColumns[0]).toContain("created_at")
      })

      it.each([MARK_FROM_DB, UNCHECKED_FAILED_AT])("mark spelled %s: an object written before the record is the deleted job's file, checked and deleted as before the mark", async (mark) => {
        h.state.selectAnswers = [{ data: [{ ...unchecked(mark), give_back_to: "aaaaaaaa-2222-4333-8444-555555555555" }], error: null }]
        // After the mark, before the record: a pass reading `failed_at` here would keep it for ever.
        h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z"), sizeBytes: 300 })

        const result = await retryFailedStorageDeletes()

        expect(h.deliverablesStillInUse).toHaveBeenCalledWith([{ key: DELIVERABLE, jobId: JOB }])
        expect(h.batchDeleteFromR2).toHaveBeenCalledWith([DELIVERABLE])
        expect(result).toMatchObject({ retried: 1, deleted: 1, released: 0 })
        expect(usage.calls).toEqual([["aaaaaaaa-2222-4333-8444-555555555555", -300]])
        // The record dropped is named by its own `failed_at`, as the database spelled it.
        expect(h.state.deleteFilters).toEqual([{ key: DELIVERABLE, failedAt: mark }])
      })

      it("an object written after the record is a new one at the key: kept, the record dropped", async () => {
        h.state.selectAnswers = [{ data: [unchecked()], error: null }]
        h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-03T00:00:00Z") })

        const result = await retryFailedStorageDeletes()

        expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
        expect(result).toMatchObject({ retried: 0, deleted: 0, released: 1 })
      })

      it("a newer job's link is asked since the record was written, less the clock allowance", async () => {
        h.state.selectAnswers = [{ data: [unchecked()], error: null }]
        h.headR2Object.mockResolvedValue({ exists: false })

        await retryFailedStorageDeletes()

        expect(h.urlsLinkedByJobsSince).toHaveBeenCalledWith([
          { url: `https://cdn.example.com/${DELIVERABLE}`, since: new Date(Date.parse(WRITTEN_AT) - CLOCK_SKEW_MS) },
        ])
      })

      it("a record with the mark and no written moment keeps its file (the earliest moment: every object is newer)", async () => {
        h.state.selectAnswers = [{ data: [unchecked(MARK_FROM_DB, null)], error: null }]
        h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z") })

        const result = await retryFailedStorageDeletes()

        expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
        expect(result).toMatchObject({ retried: 0, released: 1 })
      })

      describe("the retry pass of the release before these records existed keeps the file", () => {
        // FIXTURE: `isNewerObject` and `CLOCK_SKEW_MS` of that release's
        // backend/src/lib/storage-delete-retries.ts, copied as they were. That
        // pass runs no deleted-job check on a "job-delete" record; it deletes
        // only an object this function answers false for, and drops the record
        // of one it answers true for. Do not update it with the live function.
        const EARLIER_CLOCK_SKEW_MS = 1000
        function earlierIsNewerObject(lastModified: Date | undefined, failedAt: string): boolean {
          const began = Date.parse(failedAt)
          if (!lastModified || !Number.isFinite(began)) return true
          return lastModified.getTime() >= Math.floor(began / 1000) * 1000 - EARLIER_CLOCK_SKEW_MS
        }
        /** That pass's "jobs since" moment for a record (it only ever keeps a file). */
        const earlierSince = (failedAt: string) => new Date(Date.parse(failedAt) - EARLIER_CLOCK_SKEW_MS)

        it.each([MARK_FROM_DB, UNCHECKED_FAILED_AT])("mark spelled %s: every stored object reads as newer than the record, whenever it was written", (mark) => {
          for (const lastModified of [new Date(0), new Date(1000), new Date("2024-01-01T00:00:00Z"), new Date("2026-10-01T00:00:00Z"), new Date(), undefined]) {
            expect(earlierIsNewerObject(lastModified, mark)).toBe(true)
          }
          // Its job-link question takes a moment it can send, and reaches back before every job.
          expect(earlierSince(mark).toISOString()).toBe("1969-12-31T23:59:59.000Z")
        })

        it("the record's own moment in `failed_at` would have had that pass delete the file unchecked", () => {
          // What the mark replaces: the file predates the record, so it reads as the one that failed.
          expect(earlierIsNewerObject(new Date("2026-10-01T00:00:00Z"), WRITTEN_AT)).toBe(false)
        })

        it("a failure recorded after the check reads there as it always did", () => {
          const failedAt = "2026-10-06T08:00:00.000Z"
          expect(earlierIsNewerObject(new Date("2026-10-01T00:00:00Z"), failedAt)).toBe(false)
          expect(earlierIsNewerObject(new Date("2026-10-06T08:00:00Z"), failedAt)).toBe(true)
        })
      })
    })

    it("is not asked for any other source", async () => {
      h.state.selectAnswers = [{ data: [row(0, DELIVERABLE, null, JOB, RECORDED_AT, "retention")], error: null }]
      h.headR2Object.mockResolvedValue({ exists: true, lastModified: new Date("2026-10-01T00:00:00Z") })

      await retryFailedStorageDeletes()

      expect(h.deliverablesStillInUse).not.toHaveBeenCalled()
    })
  })

  describe("a failed delete that checked job links: a job made after the failure that links the file keeps it (decided 2026-10-09)", () => {
    // The user's own deletes that checked job links on their first try record
    // "asset" (the library delete, and the media delete through it) or "media"
    // (the media delete's row-less branch, media-process), and a job deleted for
    // good records "job-delete" for its recorded files. Their first-try
    // rules differ — the library delete held a file one of the user's jobs
    // linked, the media delete did not (the job being wiped still names the
    // url) — so the retry asks one rule of both: only a job created AFTER the
    // failure counts (a new link, like a rewritten object), and the job being
    // wiped never pins the file. The retention reapers record "retention" and
    // are retried without it.
    const FILE = "images/u-1/asset-1.png"
    const FILE_URL = `https://cdn.example.com/${FILE}`
    // A job deleted for good records its job with every file (lib/deleted-job-files.ts).
    const recordOf = (source: string, url: string | null = FILE_URL) => row(0, FILE, url, source === "job-delete" ? JOB : null, RECORDED_AT, source)

    describe.each(["asset", "media", "job-delete"])("source %s", (source) => {
      it("keeps the file and drops the record when such a job links it: no lookup in storage, no delete, no blanking", async () => {
        h.state.selectAnswers = [{ data: [recordOf(source)], error: null }]
        h.urlsLinkedByJobsSince.mockResolvedValue(new Set([FILE_URL]))

        const result = await retryFailedStorageDeletes()

        expect(h.headR2Object).not.toHaveBeenCalled()
        expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
        expect(h.blankUrlsInEveryJobOutput).not.toHaveBeenCalled()
        expect(h.state.deleteFilters).toEqual([{ key: FILE, failedAt: RECORDED_AT }])
        expect(result).toMatchObject({ retried: 0, deleted: 0, released: 1, errors: 0 })
      })

      it("asks about jobs created since the failure began, less the clock allowance (keep when unsure)", async () => {
        h.state.selectAnswers = [{ data: [recordOf(source)], error: null }]

        await retryFailedStorageDeletes()

        expect(h.urlsLinkedByJobsSince).toHaveBeenCalledWith([
          { url: FILE_URL, since: new Date(Date.parse(RECORDED_AT) - CLOCK_SKEW_MS) },
        ])
      })

      it("retries the delete when no job made since the failure links the file", async () => {
        h.state.selectAnswers = [{ data: [recordOf(source)], error: null }]

        const result = await retryFailedStorageDeletes()

        expect(h.batchDeleteFromR2).toHaveBeenCalledWith([FILE])
        expect(h.blankUrlsInEveryJobOutput).toHaveBeenCalledWith([FILE_URL])
        expect(result).toMatchObject({ retried: 1, deleted: 1, released: 0 })
      })

      it("does not ask for a record with no url (nothing a job could link)", async () => {
        h.state.selectAnswers = [{ data: [recordOf(source, null)], error: null }]

        await retryFailedStorageDeletes()

        expect(h.urlsLinkedByJobsSince).not.toHaveBeenCalled()
        expect(h.batchDeleteFromR2).toHaveBeenCalledWith([FILE])
      })

      it("asks nothing for a file another guard already keeps", async () => {
        h.state.selectAnswers = [{ data: [recordOf(source)], error: null }]
        h.keysHeldByOtherLibraryRows.mockResolvedValue(new Set([FILE]))

        const result = await retryFailedStorageDeletes()

        expect(h.urlsLinkedByJobsSince).not.toHaveBeenCalled()
        expect(result.released).toBe(1)
      })

      it("deletes nothing and drops no record when the lookup fails", async () => {
        h.state.selectAnswers = [{ data: [recordOf(source), row(0)], error: null }]
        h.urlsLinkedByJobsSince.mockRejectedValue(new Error("lookup down"))

        const result = await retryFailedStorageDeletes()

        expect(h.headR2Object).not.toHaveBeenCalled()
        expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
        expect(h.state.deletes).toEqual([])
        expect(result.errors).toBeGreaterThan(0)
      })
    })

    // Every other path — the retention reapers above all — is retried as
    // before, even were a later job to link the file. Read off the
    // `DeleteSource` union, so a new path is covered (and unguarded) by default.
    const union = readFileSync(new URL("../storage-delete.ts", import.meta.url), "utf8").match(/export type DeleteSource =([\s\S]*?)\n\n/)
    const unguarded = [...(union?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!).filter((s) => s !== "asset" && s !== "media" && s !== "job-delete")

    it("the union lists the retention reapers' source and the other paths", () => {
      expect(unguarded).toContain("retention")
      expect(unguarded.length).toBeGreaterThan(10)
    })

    describe.each(unguarded)("source %s", (source) => {
      it("is retried without asking about newer jobs", async () => {
        h.state.selectAnswers = [{ data: [recordOf(source)], error: null }]
        h.urlsLinkedByJobsSince.mockResolvedValue(new Set([FILE_URL]))

        const result = await retryFailedStorageDeletes()

        expect(h.urlsLinkedByJobsSince).not.toHaveBeenCalled()
        expect(h.batchDeleteFromR2).toHaveBeenCalledWith([FILE])
        expect(h.blankUrlsInEveryJobOutput).toHaveBeenCalledWith([FILE_URL])
        expect(result).toMatchObject({ retried: 1, deleted: 1, released: 0 })
      })
    })

    it("a retention record is counted and given up after the usual retries, never released by a newer job", async () => {
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
      h.state.selectAnswers = [{ data: [row(MAX_DELETE_RETRIES - 1, FILE, FILE_URL, JOB, RECORDED_AT, "retention")], error: null }]
      h.urlsLinkedByJobsSince.mockResolvedValue(new Set([FILE_URL]))
      h.batchDeleteFromR2.mockResolvedValue({ deleted: 0, errors: 1, notDeleted: [FILE] })

      const result = await retryFailedStorageDeletes()

      expect(h.state.updates[0]!.values).toMatchObject({ attempts: MAX_DELETE_RETRIES })
      expect(typeof h.state.updates[0]!.values.gave_up_at).toBe("string")
      expect(result).toMatchObject({ failed: 1, gaveUp: 1, released: 0 })
      errorLog.mockRestore()
    })

    it("in a mixed batch asks once, about the asset and media records only", async () => {
      const MEDIA = "videos/u-1/upload-1.mp4"
      const MEDIA_URL = `https://cdn.example.com/${MEDIA}`
      const LOC = "locations/main.png"
      h.state.selectAnswers = [{
        data: [
          recordOf("asset"),
          row(0, MEDIA, MEDIA_URL, null, RECORDED_AT, "media"),
          row(0, KEY, URL_, JOB, RECORDED_AT, "retention"),
          row(0, LOC, `https://cdn.example.com/${LOC}`, null, RECORDED_AT, "location"),
        ],
        error: null,
      }]
      // Even were a later job to link every one of them.
      h.urlsLinkedByJobsSince.mockResolvedValue(new Set([FILE_URL, MEDIA_URL, URL_, `https://cdn.example.com/${LOC}`]))

      const result = await retryFailedStorageDeletes()

      expect(h.urlsLinkedByJobsSince).toHaveBeenCalledTimes(1)
      expect(h.urlsLinkedByJobsSince.mock.calls[0]![0]).toEqual([
        expect.objectContaining({ url: FILE_URL }),
        expect.objectContaining({ url: MEDIA_URL }),
      ])
      expect(h.batchDeleteFromR2).toHaveBeenCalledWith([KEY, LOC])
      expect(result).toMatchObject({ retried: 2, released: 2 })
    })
  })
  it("a relay-owned file is never deleted either", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    h.deletableKeys.mockResolvedValue([])

    await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(h.state.deletes).toEqual([KEY])
  })

  it("deletes nothing when the guard lookup fails", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    h.keysHeldByOtherLibraryRows.mockRejectedValue(new Error("lookup down"))

    const result = await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(h.state.deletes).toEqual([])
    expect(result.errors).toBeGreaterThan(0)
  })

  it("keeps the record when the blanking fails, so the next pass finishes it", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    h.blankUrlsInEveryJobOutput.mockRejectedValue(new Error("blank down"))

    const result = await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).toHaveBeenCalledWith([KEY])
    expect(h.state.deletes).toEqual([])
    expect(result.errors).toBeGreaterThan(0)
  })

  it.each(["42P01", "PGRST205", "42703", "PGRST204"])(
    "is a no-op on a database without the record yet (%s)",
    async (code) => {
      h.state.selectAnswers = [{ data: null, error: { code, message: "missing" } }]
      const result = await retryFailedStorageDeletes()
      expect(result).toMatchObject({ retried: 0, errors: 0 })
      expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    },
  )

  it("stops the pass when counting an attempt fails, rather than re-reading the same records", async () => {
    h.state.selectAnswers = [
      { data: [row(0)], error: null },
      { data: [row(0)], error: null },
    ]
    h.batchDeleteFromR2.mockResolvedValue({ deleted: 0, errors: 1, notDeleted: [KEY] })
    h.state.updateAnswer = { data: null, error: { code: "57014", message: "timeout" } }

    const result = await retryFailedStorageDeletes()

    expect(h.batchDeleteFromR2).toHaveBeenCalledTimes(1)
    expect(result.errors).toBeGreaterThan(0)
  })
})

describe("failedKeys / keyFailures", () => {
  it("takes what storage did not confirm gone, minus what it keeps on purpose", () => {
    expect(failedKeys(["a", "b", "c"], { notDeleted: ["b", "c"], kept: ["c"] })).toEqual(["b"])
    expect(failedKeys(["a"], {})).toEqual([])
  })

  it("links an asset or location key by its public url", () => {
    const at = new Date()
    expect(keyFailures(["images/x.png"], "asset", {}, at)).toEqual([
      { key: "images/x.png", url: "https://cdn.example.com/images/x.png", source: "asset", jobId: null, attemptedAt: at },
    ])
  })
})

describe("the funnel (lib/storage-delete.ts)", () => {
  it("a batch delete records exactly the keys storage did not confirm gone, with their public url", async () => {
    h.batchDeleteFromR2.mockResolvedValue({ deleted: 1, errors: 1, notDeleted: ["b.png"], kept: [] })

    const out = await deleteKeysRecordingFailures(["a.png", "b.png"], "creature")

    expect(out.failed).toEqual(["b.png"])
    expect(h.state.upserts[0]!.rows).toEqual([recordedRow("b.png", "https://cdn.example.com/b.png", "creature", null)])
  })

  it("records the moment the delete BEGAN, taken before the delete call (independent review round)", async () => {
    // An object rewritten at the key after that moment is a new object the
    // retry must keep; a moment taken after the call would let one written in
    // between look old.
    let calledAt = 0
    h.batchDeleteFromR2.mockImplementation(async () => {
      calledAt = Date.now()
      await new Promise((r) => setTimeout(r, 5))
      return { deleted: 0, errors: 1, notDeleted: ["b.png"], kept: [] }
    })
    await deleteKeysRecordingFailures(["b.png"], "creature")
    const [recorded] = h.state.upserts[0]!.rows as Array<{ failed_at: string }>
    expect(Date.parse(recorded!.failed_at)).toBeLessThanOrEqual(calledAt)

    h.deleteFromR2.mockImplementation(async () => {
      calledAt = Date.now()
      await new Promise((r) => setTimeout(r, 5))
      throw new Error("R2 down")
    })
    await expect(deleteKeyRecordingFailure("videos/x.mp4", "media")).rejects.toThrow()
    const [single] = h.state.upserts[1]!.rows as Array<{ failed_at: string }>
    expect(Date.parse(single!.failed_at)).toBeLessThanOrEqual(calledAt)
  })

  it("records nothing when every delete succeeds", async () => {
    await deleteKeysRecordingFailures(["a.png"], "object")
    expect(h.state.upserts).toEqual([])
  })

  it("a failed record is logged by default and thrown on request", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {})
    h.batchDeleteFromR2.mockResolvedValue({ deleted: 0, errors: 1, notDeleted: ["a.png"], kept: [] })
    h.state.upsertAnswer = { data: null, error: { code: "57014", message: "timeout" } }

    await expect(deleteKeysRecordingFailures(["a.png"], "location")).resolves.toMatchObject({ failed: ["a.png"] })
    await expect(deleteKeysRecordingFailures(["a.png"], "location", { recordErrors: "throw" })).rejects.toThrow(/timeout/)
    errorLog.mockRestore()
  })

  it("a single failed delete is recorded, then rethrown so the caller's handling is unchanged", async () => {
    h.deleteFromR2.mockRejectedValue(new Error("R2 down"))

    await expect(deleteKeyRecordingFailure("videos/x.mp4", "media")).rejects.toThrow(/R2 down/)
    expect(h.state.upserts[0]!.rows).toEqual([recordedRow("videos/x.mp4", "https://cdn.example.com/videos/x.mp4", "media", null)])
  })

  it("a single delete that succeeds records nothing", async () => {
    h.deleteFromR2.mockResolvedValue(undefined)
    await deleteKeyRecordingFailure("videos/x.mp4", "media")
    expect(h.state.upserts).toEqual([])
  })

  it("never records a key storage refuses outright (a retained image or video)", async () => {
    await recordFailedDeletes([
      { key: "retained-videos/a.mp4", url: null, source: "plugin", jobId: null, attemptedAt: new Date() },
      { key: "videos/ok.mp4", url: null, source: "plugin", jobId: null, attemptedAt: new Date() },
    ])
    expect((h.state.upserts[0]!.rows as Array<{ r2_key: string }>).map((r) => r.r2_key)).toEqual(["videos/ok.mp4"])
  })
})

describe("the retry pass on every edition (startStorageDeleteRetry)", () => {
  it("runs a pass at start, with no edition gate", async () => {
    h.state.selectAnswers = [{ data: [row(0)], error: null }]
    const stop = startStorageDeleteRetry(() => {})
    await stop()
    expect(h.batchDeleteFromR2).toHaveBeenCalledWith([KEY])
  })

  it("does not start without object storage", async () => {
    h.state.storageConfigured = false
    const stop = startStorageDeleteRetry(() => {})
    await stop()
    expect(h.from).not.toHaveBeenCalled()
  })

  it("drops a record whose key storage would refuse outright, without trying it", async () => {
    h.state.selectAnswers = [{ data: [row(0, "retained-images/x.png", null, null)], error: null }]
    const result = await retryFailedStorageDeletes()
    expect(h.batchDeleteFromR2).not.toHaveBeenCalled()
    expect(h.state.deletes).toEqual(["retained-images/x.png"])
    expect(result.released).toBe(1)
  })
})
