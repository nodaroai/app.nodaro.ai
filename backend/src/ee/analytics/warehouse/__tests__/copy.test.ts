import { describe, expect, it, vi } from "vitest"
import { MirrorShrankError } from "../bigquery.js"
import { copyTables, readFrom, shapeOf, type CopyState, type TableCopy } from "../copy.js"
import { WAREHOUSE_TABLES } from "../data-map.js"
import type { Row, WarehouseTable } from "../types.js"

const NOW = Date.parse("2026-11-28T02:30:00Z")
const DAY = 86_400_000
const PLACE = "project.dataset@EU"
const mapTable = (name: string): WarehouseTable => WAREHOUSE_TABLES.find((t) => t.name === name)!
const jobs = mapTable("jobs")
const users = mapTable("users")

async function* rows(...list: Row[][]): AsyncIterable<readonly Row[]> {
  for (const batch of list) yield batch
}

/** What is remembered of a table that was copied last night. */
const state = (table: WarehouseTable, over: Partial<CopyState> = {}): CopyState => ({
  table: table.name, backfilledShape: shapeOf(table, PLACE), lastAt: new Date(NOW - DAY).toISOString(), refusedRows: null, ...over,
})

function setup(over: { states?: CopyState[]; merge?: ReturnType<typeof vi.fn>; made?: boolean; expected?: number } = {}) {
  const saved: { result: TableCopy; shape: string; full: boolean }[] = []
  const reads: { table: string; since: string | null }[] = []
  const merge = over.merge ?? vi.fn(async () => ({ read: 3, changed: 2 }))
  const ensureTable = vi.fn(async () => over.made === true)
  return {
    saved, reads, merge, ensureTable,
    deps: {
      store: { ensureTable, merge, place: () => PLACE } as never,
      expected: async () => over.expected,
      state: {
        read: async () => new Map((over.states ?? []).map((s) => [s.table, s])),
        save: async (result: TableCopy, shape: string, full: boolean) => { saved.push({ result, shape, full }) },
      },
      context: { creditUnit: { changedAt: null }, names: { kinds: new Set<string>(), models: new Set<string>() } },
      now: () => NOW,
      read: (table: WarehouseTable, since: string | null) => { reads.push({ table: table.name, since }); return rows([]) },
    },
  }
}

describe("where a night's read starts", () => {
  it("is everything, until a history was once read in full with today's columns", () => {
    expect(readFrom(jobs, undefined, NOW, PLACE)).toBeNull()
    expect(readFrom(jobs, state(jobs, { backfilledShape: "another shape" }), NOW, PLACE)).toBeNull()
    expect(readFrom(jobs, state(jobs, { lastAt: null }), NOW, PLACE)).toBeNull()
  })

  it("is the last days of a history that was, as long before the last copy as a row can still change", () => {
    expect(readFrom(jobs, state(jobs), NOW, PLACE)).toBe("2026-10-23T02:30:00.000Z")
  })

  it("leaves out no night that was missed, however many", () => {
    expect(readFrom(jobs, state(jobs, { lastAt: new Date(NOW - 60 * DAY).toISOString() }), NOW, PLACE)).toBe("2026-08-25T02:30:00.000Z")
    // A clock that was ahead then.
    expect(readFrom(jobs, state(jobs, { lastAt: new Date(NOW + DAY).toISOString() }), NOW, PLACE)).toBe("2026-10-24T02:30:00.000Z")
  })

  it("is everything where it is another warehouse", () => {
    for (const place of ["another.dataset@EU", "project.another@EU", "project.dataset@US"]) expect(readFrom(jobs, state(jobs), NOW, place)).toBeNull()
  })

  it("is always everything for a mirror", () => {
    expect(readFrom(users, state(users), NOW, PLACE)).toBeNull()
  })
})

describe("a table's shape", () => {
  it("changes when a column is added or read another way, so the history is read again", () => {
    const shape = (table: WarehouseTable) => shapeOf(table, PLACE)
    const more = { ...jobs, fields: [...jobs.fields, { name: "extra", select: "priority", type: "INT64" as const, reason: "Why runs wait." }] }
    expect(shape(more)).not.toBe(shape(jobs))
    const other = { ...jobs, fields: jobs.fields.map((f) => (f.name === "origin" && "select" in f ? { ...f, select: "source_kind" } : f)) }
    expect(shape(other)).not.toBe(shape(jobs))
    // One that was sent as it is and now only by a name the app knows: what was already sent is sent again.
    const asItIs = { ...jobs, fields: jobs.fields.map((f) => ("known" in f ? Object.fromEntries(Object.entries(f).filter(([name]) => name !== "known")) as typeof f : f)) }
    expect(jobs.fields.some((f) => "known" in f)).toBe(true)
    expect(shape(asItIs)).not.toBe(shape(jobs))
    expect(shape({ ...jobs, description: "Other words." })).toBe(shape(jobs))
    const byWriting = mapTable("stripe_charges")
    expect(shape({ ...byWriting, copy: { kind: "history", by: "created_at", windowDays: 1 } })).not.toBe(shape(byWriting))
  })
})

describe("copyTables", () => {
  it("makes each table, copies it its own way and remembers a full read", async () => {
    const { deps, saved, merge, ensureTable } = setup()
    const results = await copyTables([users, jobs], deps)
    expect(results.map((r) => [r.table, r.status, r.full, r.read, r.changed])).toEqual([["users", "ok", true, 3, 2], ["jobs", "ok", true, 3, 2]])
    expect(ensureTable).toHaveBeenCalledTimes(2)
    expect(merge.mock.calls.map((c) => [(c[0] as { name: string }).name, c[1], c[3]])).toEqual([["users", ["user_id"], "mirror"], ["jobs", ["id"], "history"]])
    expect(saved.map((s) => [s.result.table, s.full, s.shape, s.result.startedAt])).toEqual([["users", true, shapeOf(users, PLACE), NOW], ["jobs", true, shapeOf(jobs, PLACE), NOW]])
  })

  it("reads only the last days of a history that was read in full", async () => {
    const { deps, saved, reads } = setup({ states: [state(jobs)] })
    await copyTables([jobs], deps)
    expect(reads).toEqual([{ table: "jobs", since: "2026-10-23T02:30:00.000Z" }])
    expect(saved[0]!.full).toBe(false)
  })

  it("reads all of a history whose table was not there any more, or holds nothing: somebody emptied the warehouse", async () => {
    const { deps, saved, reads } = setup({ states: [state(jobs)], made: true })
    await copyTables([jobs], deps)
    expect(reads).toEqual([{ table: "jobs", since: null }])
    expect(saved[0]).toMatchObject({ full: true, result: { full: true } })
  })

  it("goes on when one table fails, and does not count its history as read", async () => {
    const merge = vi.fn().mockRejectedValueOnce(new Error("quota")).mockResolvedValueOnce({ read: 1, changed: 1 })
    const { deps, saved } = setup({ merge })
    const results = await copyTables([jobs, users], deps)
    expect(results.map((r) => [r.table, r.status, r.problem])).toEqual([["jobs", "failed", "quota"], ["users", "ok", undefined]])
    expect(saved[0]).toMatchObject({ full: false })
  })

  it("says when nothing was removed because far too much would have been", async () => {
    const merge = vi.fn().mockRejectedValue(new MirrorShrankError("users", 1_600, 3))
    const { deps, saved } = setup({ merge })
    expect((await copyTables([users], deps))[0]).toMatchObject({ status: "failed", refusedRows: 3 })
    // How few there were is remembered for the night after.
    expect(saved[0]!.result.refusedRows).toBe(3)
  })

  it("takes a mirror that lost most of its rows for what it is, once it is sure they are gone", async () => {
    const asked = async (table: WarehouseTable, over: Parameters<typeof setup>[0], read: number): Promise<boolean> => {
      const { deps, merge } = setup(over)
      await copyTables([table], deps)
      return (merge.mock.calls[0]![4] as (read: number) => Promise<boolean>)(read)
    }
    // Of the accounts the app says how many there must be.
    expect(await asked(users, { expected: 40 }, 40)).toBe(true)
    expect(await asked(users, { expected: 40 }, 41)).toBe(true)
    expect(await asked(users, { expected: 40, states: [state(users, { refusedRows: 39 })] }, 39)).toBe(false)
    expect(await asked(users, { expected: 0 }, 0)).toBe(false)
    // Of the others the night before does: as few as then.
    const shares = mapTable("shares")
    expect(await asked(shares, {}, 10)).toBe(false)
    expect(await asked(shares, { states: [state(shares)] }, 10)).toBe(false)
    expect(await asked(shares, { states: [state(shares, { refusedRows: 10 })] }, 10)).toBe(true)
    expect(await asked(shares, { states: [state(shares, { refusedRows: 10 })] }, 11)).toBe(true)
    expect(await asked(shares, { states: [state(shares, { refusedRows: 10 })] }, 5)).toBe(false)
    expect(await asked(shares, { states: [state(shares, { refusedRows: 10 })] }, 14)).toBe(false)
    // None at all, two nights in a row: there are none.
    expect(await asked(shares, {}, 0)).toBe(false)
    expect(await asked(shares, { states: [state(shares, { refusedRows: 10 })] }, 0)).toBe(false)
    expect(await asked(shares, { states: [state(shares, { refusedRows: 0 })] }, 0)).toBe(true)
  })

  it("copies nothing at all while the map holds something that may not leave", async () => {
    const { deps, merge } = setup()
    const bad = { ...users, fields: [...users.fields, { name: "email", select: "email", type: "STRING" as const, reason: "To write to them about it." }] }
    await expect(copyTables([bad], deps)).rejects.toThrow(/may not be exported/)
    expect(merge).not.toHaveBeenCalled()
  })

  it("copies no table whose rows cannot be told safely, and every other one", async () => {
    const { deps, merge, reads } = setup()
    const results = await copyTables([users, jobs, mapTable("credit_transactions")], { ...deps, context: { creditUnit: null, names: null }, missing: { names: "the names could not be read" } })
    expect(results.map((r) => [r.table, r.status, r.problem])).toEqual([
      ["users", "ok", undefined], ["jobs", "failed", "the names could not be read"], ["credit_transactions", "failed", "it is told by what is not known (creditUnit)"],
    ])
    expect(reads.map((r) => r.table)).toEqual(["users"])
    expect(merge).toHaveBeenCalledTimes(1)
  })

  it("does not fail a copy whose state could not be saved, and says so", async () => {
    const { deps } = setup()
    const results = await copyTables([users], { ...deps, state: { ...deps.state, save: async () => { throw new Error("no table") } } })
    expect(results[0]).toMatchObject({ status: "ok", problem: expect.stringContaining("no table") })
  })
})
