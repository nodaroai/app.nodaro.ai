/**
 * KIE balance snapshots, per environment (ee/billing/kie-credit-snapshots.ts):
 * staging and production share the database and both record hourly, so a row
 * says which environment recorded it (migration 905) and a reader takes its
 * own environment's newest, falling back, and saying so, to the newest of
 * any environment. Both halves work on a database the migration has not
 * reached yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Row = { credits: unknown; recorded_at: string; runtime_env: string | null }

const h = vi.hoisted(() => ({
  rows: [] as Row[],
  /** The database has no runtime_env column yet. */
  noColumn: false,
  readError: null as { message: string; code?: string } | null,
  insertError: null as { message: string; code?: string } | null,
  inserts: [] as Array<Record<string, unknown>>,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table !== "kie_credit_snapshots") throw new Error(`unexpected table ${table}`)
      let env: string | undefined
      let from: string | undefined
      let to: string | undefined
      let ascending = true
      const answer = (n?: number) => {
        if (env !== undefined && h.noColumn) return { data: null, error: { code: "42703", message: "column runtime_env does not exist" } }
        if (h.readError) return { data: null, error: h.readError }
        const rows = h.rows
          .filter((r) => (env === undefined || r.runtime_env === env) && (from === undefined || r.recorded_at >= from) && (to === undefined || r.recorded_at < to))
          .sort((a, b) => (ascending ? a.recorded_at.localeCompare(b.recorded_at) : b.recorded_at.localeCompare(a.recorded_at)))
        return { data: rows.slice(0, n ?? rows.length).map(({ credits, recorded_at }) => ({ credits, recorded_at })), error: null }
      }
      const chain = {
        insert: async (row: Record<string, unknown>) => {
          if ("runtime_env" in row && h.noColumn) return { error: { code: "PGRST204", message: "Could not find the 'runtime_env' column" } }
          h.inserts.push(row)
          return { error: h.insertError }
        },
        select: () => chain,
        eq: (column: string, value: string) => { if (column === "runtime_env") env = value; return chain },
        gte: (_column: string, value: string) => { from = value; return chain },
        lt: (_column: string, value: string) => { to = value; return chain },
        order: (_column: string, opts: { ascending: boolean }) => { ascending = opts.ascending; return chain },
        limit: async (n: number) => answer(n),
        then: (resolve: (v: unknown) => void) => resolve(answer()),
      }
      return chain
    },
  },
}))

import { insertKieCreditSnapshot, kieCreditReadingBefore, kieCreditReadingsBetween, latestKieCreditSnapshot } from "../kie-credit-snapshots.js"

const ENV = "staging"

beforeEach(() => {
  h.rows = []
  h.noColumn = false
  h.readError = null
  h.insertError = null
  h.inserts = []
  vi.stubEnv("RUNTIME_ENV", ENV)
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe("insertKieCreditSnapshot", () => {
  it("stamps the row with the environment that recorded it", async () => {
    expect(await insertKieCreditSnapshot(2485.98)).toBeNull()
    expect(h.inserts).toEqual([{ credits: 2485.98, runtime_env: ENV }])
  })

  it("on a database without the column, records the row unstamped: no reading is lost", async () => {
    h.noColumn = true
    expect(await insertKieCreditSnapshot(12)).toBeNull()
    expect(h.inserts).toEqual([{ credits: 12 }])
  })

  it("answers any other failure, and tries nothing else", async () => {
    h.insertError = { code: "23502", message: "null value" }
    expect(await insertKieCreditSnapshot(12)).toBe("null value")
    expect(h.inserts).toEqual([{ credits: 12, runtime_env: ENV }])
  })
})

describe("latestKieCreditSnapshot", () => {
  it("this environment's newest reading, even when another environment recorded later", async () => {
    h.rows = [
      { credits: 100, recorded_at: "2026-12-05T09:15:00Z", runtime_env: ENV },
      { credits: "120.5", recorded_at: "2026-12-05T10:15:00Z", runtime_env: ENV },
      { credits: 999, recorded_at: "2026-12-05T10:16:00Z", runtime_env: "production" },
      { credits: 5, recorded_at: "2026-12-05T11:00:00Z", runtime_env: null },
    ]
    expect(await latestKieCreditSnapshot()).toEqual({ credits: 120.5, recordedAt: "2026-12-05T10:15:00.000Z", sameEnvironment: true })
  })

  it("with none of this environment's yet, the newest of any, marked as not this environment's", async () => {
    h.rows = [
      { credits: 999, recorded_at: "2026-12-05T10:16:00Z", runtime_env: "production" },
      { credits: 5, recorded_at: "2026-12-05T09:00:00Z", runtime_env: null },
    ]
    expect(await latestKieCreditSnapshot()).toEqual({ credits: 999, recordedAt: "2026-12-05T10:16:00.000Z", sameEnvironment: false })
  })

  it("on a database without the column, the newest row, marked as not this environment's", async () => {
    h.noColumn = true
    h.rows = [{ credits: 7, recorded_at: "2026-12-05T10:15:00Z", runtime_env: null }]
    expect(await latestKieCreditSnapshot()).toEqual({ credits: 7, recordedAt: "2026-12-05T10:15:00.000Z", sameEnvironment: false })
  })

  it("null when no reading was ever recorded", async () => {
    expect(await latestKieCreditSnapshot()).toBeNull()
  })

  it("throws, never null, when the readings cannot be read or the newest is not a balance and a time", async () => {
    h.readError = { message: "connection reset" }
    await expect(latestKieCreditSnapshot()).rejects.toThrow(/could not be read: connection reset/)
    h.readError = null
    h.rows = [{ credits: null, recorded_at: "2026-12-05T10:15:00Z", runtime_env: ENV }]
    await expect(latestKieCreditSnapshot()).rejects.toThrow(/malformed/)
    h.rows = [{ credits: 5, recorded_at: "yesterday-ish", runtime_env: ENV }]
    await expect(latestKieCreditSnapshot()).rejects.toThrow(/malformed/)
  })
})

describe("kieCreditReadingsBetween / kieCreditReadingBefore (the alerts, the digest, the history page)", () => {
  const ROWS: Row[] = [
    { credits: 900, recorded_at: "2026-12-05T08:15:00Z", runtime_env: ENV },
    { credits: 5000, recorded_at: "2026-12-05T08:16:00Z", runtime_env: "production" },
    { credits: "880", recorded_at: "2026-12-05T09:15:00Z", runtime_env: ENV },
    { credits: 4900, recorded_at: "2026-12-05T09:16:00Z", runtime_env: "production" },
    { credits: 700, recorded_at: "2026-12-04T23:00:00Z", runtime_env: null },
  ]

  it("this environment's readings of the window, oldest first, never another's mixed in", async () => {
    h.rows = ROWS
    expect(await kieCreditReadingsBetween("2026-12-05T00:00:00Z")).toEqual({
      rows: [{ credits: 900, recorded_at: "2026-12-05T08:15:00Z" }, { credits: 880, recorded_at: "2026-12-05T09:15:00Z" }],
      sameEnvironment: true,
    })
    expect((await kieCreditReadingsBetween("2026-12-05T00:00:00Z", "2026-12-05T09:00:00Z")).rows).toEqual([{ credits: 900, recorded_at: "2026-12-05T08:15:00Z" }])
  })

  it("with none of its own in the window, every environment's, marked", async () => {
    h.rows = ROWS.filter((r) => r.runtime_env !== ENV)
    expect(await kieCreditReadingsBetween("2026-12-05T00:00:00Z")).toEqual({
      rows: [{ credits: 5000, recorded_at: "2026-12-05T08:16:00Z" }, { credits: 4900, recorded_at: "2026-12-05T09:16:00Z" }],
      sameEnvironment: false,
    })
  })

  it("on a database without the column, every environment's, marked", async () => {
    h.noColumn = true
    h.rows = ROWS
    expect((await kieCreditReadingsBetween("2026-12-05T09:00:00Z")).sameEnvironment).toBe(false)
  })

  it("the reading before a window: this environment's when the window was, else any", async () => {
    h.rows = ROWS
    expect(await kieCreditReadingBefore("2026-12-05T09:00:00Z", true)).toEqual({ credits: 900, recorded_at: "2026-12-05T08:15:00Z" })
    expect(await kieCreditReadingBefore("2026-12-05T09:00:00Z", false)).toEqual({ credits: 5000, recorded_at: "2026-12-05T08:16:00Z" })
    expect(await kieCreditReadingBefore("2026-12-05T08:00:00Z", true)).toBeNull()
  })

  it("throws when the readings cannot be read", async () => {
    h.readError = { message: "connection reset" }
    await expect(kieCreditReadingsBetween("2026-12-05T00:00:00Z")).rejects.toThrow(/could not be read/)
  })
})
