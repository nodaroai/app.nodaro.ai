/**
 * The open run on the settings row (open-run.ts): every write names the run
 * it is about, so a process that lost its run changes nothing; the heartbeat
 * says when the run was taken over; a database without the 883 columns makes
 * an untracked run that behaves as before.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const db = vi.hoisted(() => ({
  calls: [] as Array<{ op: string; values?: unknown; filters: string[] }>,
  /** Rows the next statements change (one per statement, in order); default 1. */
  answers: [] as Array<{ data?: unknown; error?: { code?: string; message?: string } | null }>,
  written: [] as unknown[],
}))

vi.mock("../../../../lib/supabase.js", () => {
  const from = () => {
    const call = { op: "select", values: undefined as unknown, filters: [] as string[] }
    db.calls.push(call)
    const answer = () => db.answers.shift() ?? { data: [{ id: 1 }], error: null }
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (values: unknown) => {
        call.op = "update"
        call.values = values
        return chain
      },
      eq: (col: string, v: unknown) => {
        call.filters.push(`${col}=${String(v)}`)
        return chain
      },
      or: (f: string) => {
        call.filters.push(`or(${f})`)
        return chain
      },
      maybeSingle: () => Promise.resolve(answer()),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(answer()).then(ok, bad),
    }
    return chain
  }
  return { supabase: { from } }
})
vi.mock("../store.js", () => ({
  writeSettings: vi.fn(async (patch: unknown) => {
    db.written.push(patch)
    return {}
  }),
}))

import { RUN_STALE_MS, beatRun, closeRun, isStale, keepRun, openRun, readOpenRun, resumeRun, type OpenRun } from "../open-run.js"

const now = new Date("2026-11-02T05:00:00Z")
const run: OpenRun = { id: "run-1", day: "2026-11-02", startedAt: "2026-11-02T04:00:00Z", beatAt: "2026-11-02T04:59:00Z", resumes: 0, searchesBefore: 3 }
const lastRun = { at: run.startedAt, sourcesRead: 1, namesSeen: 2, searchesUsed: 3, stoppedEarly: null }

beforeEach(() => {
  db.calls = []
  db.answers = []
  db.written = []
})

describe("isStale", () => {
  it("is stale once the heartbeat is older than RUN_STALE_MS, or missing", () => {
    expect(isStale(run, now)).toBe(false)
    expect(isStale({ ...run, beatAt: new Date(now.getTime() - RUN_STALE_MS - 1).toISOString() }, now)).toBe(true)
    expect(isStale({ ...run, beatAt: null }, now)).toBe(true)
  })
})

describe("the run's writes", () => {
  it("opens a run only when none is open or the open one is stale", async () => {
    const opened = await openRun("2026-11-02", now, 7)
    expect(opened).toMatchObject({ day: "2026-11-02", searchesBefore: 7, resumes: 0 })
    expect(opened!.id).toMatch(/[0-9a-f-]{36}/)
    expect(db.calls[0]!.filters.join(" ")).toContain("or(run_id.is.null,run_beat_at.is.null,run_beat_at.lt.2026-11-02T04:55:00.000Z)")
  })

  it("answers null when a live run is open (no row changed, the row exists)", async () => {
    db.answers = [{ data: [], error: null }, { data: { id: 1 }, error: null }]
    expect(await openRun("2026-11-02", now, 0)).toBeNull()
  })

  it("an untracked run when the database has no run columns", async () => {
    db.answers = [{ data: null, error: { code: "PGRST204", message: "no column" } }]
    expect(await openRun("2026-11-02", now, 0)).toMatchObject({ id: null, day: "2026-11-02" })
    db.answers = [{ data: null, error: { code: "42703", message: "no column" } }]
    expect(await readOpenRun()).toBeNull()
  })

  it("resumes, beats and closes only the run they name", async () => {
    const resumed = await resumeRun(run, now, 2)
    expect(resumed).toMatchObject({ resumes: 2, startedAt: run.startedAt, day: run.day })
    expect(resumed!.id).not.toBe(run.id)
    expect(db.calls[0]!.filters).toContain("run_id=run-1")
    expect(await beatRun(run)).toBe(true)
    expect(db.calls[1]!.filters).toContain("run_id=run-1")
    expect(await closeRun(run, lastRun)).toBe(true)
    expect(db.calls[2]!.values).toMatchObject({ run_id: null, last_run: lastRun, last_run_date: "2026-11-02" })
    expect(db.calls[2]!.filters).toContain("run_id=run-1")
  })

  it("a run taken over elsewhere changes nothing", async () => {
    db.answers = [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }]
    expect(await resumeRun(run, now, 1)).toBeNull()
    expect(await beatRun(run)).toBe(false)
    expect(await closeRun(run, lastRun)).toBe(false)
  })

  it("an untracked run writes its report as before", async () => {
    expect(await closeRun({ ...run, id: null }, lastRun)).toBe(true)
    expect(db.written).toEqual([{ lastRun, lastRunDate: "2026-11-02" }])
    expect(db.calls).toEqual([])
  })
})

describe("keepRun", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("beats on its interval and stops holding once the run was taken over", async () => {
    const kept = keepRun(run, 1000)
    await vi.advanceTimersByTimeAsync(1000)
    expect(kept.held()).toBe(true)
    db.answers = [{ data: [], error: null }]
    await vi.advanceTimersByTimeAsync(1000)
    expect(kept.held()).toBe(false)
    kept.stop()
    const beats = db.calls.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(db.calls.length).toBe(beats)
  })

  it("a failed heartbeat keeps the run, until none has landed for nearly the stale time", async () => {
    const kept = keepRun(run, 60_000)
    db.answers = [{ data: null, error: { message: "network" } }]
    await vi.advanceTimersByTimeAsync(60_000)
    expect(kept.held()).toBe(true)
    db.answers = Array.from({ length: 5 }, () => ({ data: null, error: { message: "network" } }))
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    expect(kept.held()).toBe(false)
    kept.stop()
  })
})
